import * as fs from "fs";
import { JSDOM } from "jsdom";

interface Product {
  arabicName: string;
  englishName: string;
  pricePerGram: string;
  currency: string;
  sizes: string;
  productUrl: string;
  imageUrl: string;
  sku: string;
  category: string;
  stock: string;
  description: string;
}

interface VariationImage {
  full_src?: string;
  url?: string;
  src?: string;
}

interface ProductVariation {
  sku?: string;
  availability_html?: string;
  image?: VariationImage;
  weight?: string;
  weight_unit?: string;
  display_price?: number;
  stock_quantity?: number;
  in_stock?: boolean;
  attributes?: Record<string, string>;
}

interface ProductNameParts {
  arabicName: string;
  englishName: string;
}

interface PriceParts {
  price: string;
  currency: string;
}

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  pageUrls: Map<number, string>;
}

const productColumns: Array<keyof Product> = [
  "arabicName",
  "englishName",
  "pricePerGram",
  "currency",
  "sizes",
  "productUrl",
  "imageUrl",
  "sku",
  "category",
  "stock",
  "description",
];

function escapeCsvField(value: string): string {
  const field = String(value).replace(/\r?\n/g, " ");
  if (/[",\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

function productsToCsvLines(products: Product[]): string[] {
  return products.map((product) =>
    productColumns.map((col) => escapeCsvField(product[col])).join(","),
  );
}

const CSV_FILENAME = "kimatechalex-products.csv";

function extractWeightGrams(text: string): number | null {
  const normalized = text.replace(/,/g, ".");
  const patterns: Array<{ re: RegExp; toGrams: (n: number) => number }> = [
    { re: /(\d+(?:\.\d+)?)\s*(?:kg|كيلو)\b/i, toGrams: (n) => n * 1000 },
    { re: /(\d+(?:\.\d+)?)\s*(?:gm|gms|gram|grams|غرام)\b/i, toGrams: (n) => n },
    { re: /(\d+(?:\.\d+)?)\s*g\b/i, toGrams: (n) => n },
    { re: /(\d+(?:\.\d+)?)\s*(?:l|ltr|ltrs|liter|litres|litr)\b/i, toGrams: (n) => n * 1000 },
    { re: /(\d+(?:\.\d+)?)\s*(?:ml|مل)\b/i, toGrams: (n) => n },
    { re: /(\d+(?:\.\d+)?)\s*(?:oz|ounce)\b/i, toGrams: (n) => n * 28.3495 },
    { re: /(\d+(?:\.\d+)?)\s*(?:lb|lbs|pound)\b/i, toGrams: (n) => n * 453.592 },
  ];
  for (const { re, toGrams } of patterns) {
    const match = normalized.match(re);
    if (match) {
      const value = parseFloat(match[1]);
      if (Number.isFinite(value) && value > 0) {
        return toGrams(value);
      }
    }
  }
  return null;
}

function extractSizes(variations: ProductVariation[]): string[] {
  const sizes: string[] = [];
  for (const v of variations) {
    if (!v.attributes) continue;
    for (const value of Object.values(v.attributes)) {
      const trimmed = cleanTextGlobal(value);
      if (trimmed && !sizes.includes(trimmed)) {
        sizes.push(trimmed);
      }
    }
  }
  return sizes;
}

function cleanTextGlobal(value = ""): string {
  return String(value)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function computePricePerGram(variations: ProductVariation[]): string | null {
  const pricesPerGram: number[] = [];

  for (const v of variations) {
    if (v.display_price == null || v.display_price <= 0) continue;

    let weightGrams: number | null = null;
    if (v.weight && v.weight_unit) {
      const val = parseFloat(v.weight);
      if (Number.isFinite(val) && val > 0) {
        const unit = v.weight_unit.toLowerCase();
        if (unit === "kg") weightGrams = val * 1000;
        else if (unit === "g" || unit === "gm") weightGrams = val;
        else if (unit === "lb" || unit === "lbs") weightGrams = val * 453.592;
        else if (unit === "oz") weightGrams = val * 28.3495;
        else weightGrams = val;
      }
    }

    if (weightGrams == null && v.attributes) {
      weightGrams = extractWeightGrams(Object.values(v.attributes).join(" "));
    }

    if (weightGrams && weightGrams > 0) {
      pricesPerGram.push(v.display_price / weightGrams);
    }
  }

  if (pricesPerGram.length === 0) return null;

  const avg = pricesPerGram.reduce((a, b) => a + b, 0) / pricesPerGram.length;
  return avg.toFixed(4);
}

function parseStockFromText(text: string): number | null {
  const match = text.match(/(\d+)/);
  if (match) {
    const val = parseInt(match[1], 10);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  return null;
}

function extractStockFromVariations(variations: ProductVariation[]): string {
  if (variations.length === 0) return "";

  let total = 0;
  let hasStockData = false;

  for (const v of variations) {
    if (v.stock_quantity != null && v.stock_quantity >= 0) {
      total += v.stock_quantity;
      hasStockData = true;
    }
  }

  if (hasStockData) return String(total);

  for (const v of variations) {
    if (v.availability_html) {
      const text = cleanTextGlobal(
        new JSDOM(`<body>${v.availability_html}</body>`).window.document.body.textContent || "",
      );
      const num = parseStockFromText(text);
      if (num != null) return String(num);
    }
  }

  const allInStock = variations.every((v) => v.in_stock === true);
  if (allInStock) return "In stock";

  const allOutOfStock = variations.every((v) => v.in_stock === false);
  if (allOutOfStock) return "Out of stock";

  return "";
}

function initCsvFile(): void {
  const header = productColumns.join(",");
  fs.writeFileSync(CSV_FILENAME, "\ufeff" + header + "\n", "utf8");
  console.log(`Created ${CSV_FILENAME}`);
}

function appendProductsToCsv(products: Product[]): void {
  const lines = productsToCsvLines(products);
  fs.appendFileSync(CSV_FILENAME, lines.join("\n") + "\n", "utf8");
  console.log(`Appended ${products.length} product(s) to ${CSV_FILENAME}`);
}

async function scrapeKimaTechAlexProducts(
  startUrl = "https://kimatechalex.com/shop/",
): Promise<Product[]> {
  const products: Product[] = [];
  const seenProducts = new Set<string>();
  const visitedPages = new Set<string>();

  const cleanText = (value = ""): string =>
    String(value)
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const toAbsoluteUrl = (
    url: string | null | undefined,
    baseUrl: string,
  ): string => {
    if (!url) return "";
    try {
      return new URL(url, baseUrl).href;
    } catch {
      return "";
    }
  };

  const buildPageUrl = (pageNumber: number, sampleUrl: string): string => {
    const parsedUrl = new URL(sampleUrl);
    if (pageNumber === 1) {
      parsedUrl.pathname = parsedUrl.pathname.replace(/\/page\/\d+\/?$/, "/");
      return parsedUrl.href;
    }
    if (/\/page\/\d+\/?$/.test(parsedUrl.pathname)) {
      parsedUrl.pathname = parsedUrl.pathname.replace(
        /\/page\/\d+\/?$/,
        `/page/${pageNumber}/`,
      );
      return parsedUrl.href;
    }
    parsedUrl.pathname = parsedUrl.pathname.replace(
      /\/?$/,
      `/page/${pageNumber}/`,
    );
    return parsedUrl.href;
  };

  const parseHtml = (html: string): Document =>
    new JSDOM(html).window.document as unknown as Document;

  const fetchHtmlDocument = async (url: string): Promise<Document> => {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!response.ok) {
      throw new Error(
        `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
      );
    }
    return parseHtml(await response.text());
  };

  const decodeHtml = (value = ""): string => {
    const dom = new JSDOM(`<body>${value}</body>`);
    return dom.window.document.body.textContent || "";
  };

  const getProductCards = (doc: Document): Element[] => {
    const selectors = [
      ".products[data-source='main_loop'] .wd-product.product-grid-item",
      ".wd-products-element .wd-product.product-grid-item",
      ".woocommerce .products .product",
      ".product-grid-item",
    ];
    for (const selector of selectors) {
      const cards = [...doc.querySelectorAll(selector)].filter((card) => {
        const productLink = card.querySelector(
          ".wd-entities-title a[href], .product-image-link[href], a[href*='/product/']",
        );
        const hasTitle = card.querySelector(
          ".wd-entities-title, .woocommerce-loop-product__title, h2, h3",
        );
        return Boolean(productLink && hasTitle);
      });
      if (cards.length) return cards;
    }
    return [];
  };

  const splitProductName = (name: string): ProductNameParts => {
    const text = cleanText(name);
    const arabicMatches =
      text.match(/[\u0600-\u06FF][\u0600-\u06FF\s\u060C()\-]*/g) || [];
    const arabicName = cleanText(arabicMatches.join(" "));
    const englishName = cleanText(
      text.replace(/[\u0600-\u06FF\s\u060C]+/g, " "),
    );
    return { arabicName, englishName };
  };

  const extractPrice = (card: Element): PriceParts => {
    const priceNode = card.querySelector(".price");
    const currency = cleanText(
      card.querySelector(".woocommerce-Price-currencySymbol")?.textContent ||
        "",
    );
    if (!priceNode) {
      return { price: "", currency };
    }
    const screenReaderText = cleanText(
      priceNode.querySelector(".screen-reader-text")?.textContent || "",
    );
    const visibleText = cleanText(priceNode.textContent || "");
    const price = cleanText(
      screenReaderText || visibleText.replace(currency, ` ${currency}`),
    );
    return { price, currency };
  };

  const getPaginationInfo = (
    doc: Document,
    pageUrl: string,
  ): PaginationInfo => {
    const pageUrls = new Map<number, string>();
    const currentPage =
      Number(
        doc.querySelector(".page-numbers.current")?.textContent?.trim() || "1",
      ) || 1;
    pageUrls.set(currentPage, pageUrl);

    for (const link of doc.querySelectorAll<HTMLAnchorElement>(
      ".woocommerce-pagination a.page-numbers[href]",
    )) {
      const label = cleanText(link.textContent || "");
      const pageNumber = Number(label);
      if (Number.isFinite(pageNumber) && pageNumber > 0) {
        pageUrls.set(
          pageNumber,
          toAbsoluteUrl(link.getAttribute("href"), pageUrl),
        );
      }
    }

    const linkedMaxPage = Math.max(currentPage, ...pageUrls.keys());
    const relNextUrl = toAbsoluteUrl(
      doc.querySelector("link[rel='next']")?.getAttribute("href"),
      pageUrl,
    );
    const sampleUrl = pageUrls.get(linkedMaxPage) || relNextUrl || pageUrl;

    for (let pageNumber = 1; pageNumber <= linkedMaxPage; pageNumber += 1) {
      if (!pageUrls.has(pageNumber)) {
        pageUrls.set(pageNumber, buildPageUrl(pageNumber, sampleUrl));
      }
    }

    return { currentPage, totalPages: linkedMaxPage, pageUrls };
  };

  const extractVariations = (card: Element): ProductVariation[] => {
    const raw =
      card
        .querySelector("[data-product_variations]")
        ?.getAttribute("data-product_variations") || "";
    if (!raw) return [];
    try {
      return JSON.parse(decodeHtml(raw)) as ProductVariation[];
    } catch {
      return [];
    }
  };

  const extractImageUrl = (
    card: Element,
    variations: ProductVariation[],
    pageUrl: string,
  ): string => {
    const image =
      card.querySelector<HTMLImageElement>(".product-image-link img") ||
      card.querySelector<HTMLImageElement>(
        "img.attachment-woocommerce_thumbnail",
      ) ||
      card.querySelector<HTMLImageElement>("img");

    const fromImage =
      image?.getAttribute("data-src") ||
      image?.getAttribute("data-lazy-src") ||
      image?.getAttribute("src") ||
      "";

    const fromSlider =
      card.querySelector("[data-image-url]")?.getAttribute("data-image-url") ||
      "";
    const fromVariation =
      variations.find((v) => v.image?.full_src)?.image?.full_src ||
      variations.find((v) => v.image?.url)?.image?.url ||
      variations.find((v) => v.image?.src)?.image?.src ||
      "";

    return toAbsoluteUrl(fromVariation || fromSlider || fromImage, pageUrl);
  };

  const enrichFromProductPage = async (product: Product): Promise<Product> => {
    if (!product.productUrl) return product;
    try {
      const doc = await fetchHtmlDocument(product.productUrl);
      const sku = cleanTextGlobal(
        doc.querySelector(".sku")?.textContent ||
          doc.querySelector("[itemprop='sku']")?.textContent ||
          "",
      );
      const stockText = cleanTextGlobal(
        doc.querySelector(".stock")?.textContent ||
          doc.querySelector(".availability")?.textContent ||
          doc.querySelector("[itemprop='availability']")?.getAttribute("content") ||
          doc.querySelector(".woocommerce-product-availability")?.textContent ||
          "",
      );
      const stockFromPage =
        product.stock || parseStockFromText(stockText)?.toString() || "";
      const category = cleanTextGlobal(
        [...doc.querySelectorAll(".posted_in a, .product_meta a[rel='tag']")]
          .map((link) => link.textContent)
          .join(", "),
      );
      const description = cleanTextGlobal(
        doc.querySelector(".woocommerce-product-details__short-description")
          ?.textContent ||
          doc.querySelector("#tab-description")?.textContent ||
          doc.querySelector(".woocommerce-Tabs-panel--description")
            ?.textContent ||
          "",
      );

      return {
        ...product,
        sku: product.sku || sku,
        category: product.category || category,
        stock: stockFromPage,
        description,
      };
    } catch {
      return product;
    }
  };

  const extractProductsFromPage = async (
    doc: Document,
    pageUrl: string,
  ): Promise<Product[]> => {
    const pageProducts: Product[] = [];
    for (const card of getProductCards(doc)) {
      const titleLink =
        card.querySelector<HTMLAnchorElement>(".wd-entities-title a[href]") ||
        card.querySelector<HTMLAnchorElement>("h3 a[href]") ||
        card.querySelector<HTMLAnchorElement>(".product-image-link[href]") ||
        card.querySelector<HTMLAnchorElement>("a[href*='/product/']");

      const productUrl = toAbsoluteUrl(
        titleLink?.getAttribute("href"),
        pageUrl,
      );
      if (!productUrl || seenProducts.has(productUrl)) continue;

      const name = cleanTextGlobal(
        titleLink?.textContent || titleLink?.getAttribute("aria-label") || "",
      );
      const { arabicName, englishName } = splitProductName(name);
      const variations = extractVariations(card);
      const { price, currency } = extractPrice(card);

      const variationSkus = variations
        .map((v) => cleanTextGlobal(v.sku || ""))
        .filter(Boolean);

      const sizes = extractSizes(variations);
      const pricePerGram = computePricePerGram(variations);

      const product: Product = {
        arabicName,
        englishName,
        pricePerGram: pricePerGram || price,
        currency,
        sizes: sizes.join(", "),
        productUrl,
        imageUrl: extractImageUrl(card, variations, pageUrl),
        sku: cleanTextGlobal(
          card
            .querySelector("[data-product_sku]")
            ?.getAttribute("data-product_sku") ||
            [...new Set(variationSkus)].join(", "),
        ),
        category: cleanTextGlobal(
          [...card.querySelectorAll(".wd-product-cats a, a[rel='tag']")]
            .map((link) => link.textContent)
            .join(", "),
        ),
        stock: extractStockFromVariations(variations),
        description: "",
      };

      seenProducts.add(productUrl);
      pageProducts.push(product);
    }
    return Promise.all(pageProducts.map(enrichFromProductPage));
  };

  const firstDoc = await fetchHtmlDocument(startUrl);
  const pagination = getPaginationInfo(firstDoc, startUrl);

  console.log(
    `Detected ${pagination.totalPages} shop page(s). Current page: ${pagination.currentPage}.`,
  );

  initCsvFile();

  for (
    let pageNumber = 1;
    pageNumber <= pagination.totalPages;
    pageNumber += 1
  ) {
    const pageUrl = pagination.pageUrls.get(pageNumber);
    if (!pageUrl || visitedPages.has(pageUrl)) continue;
    visitedPages.add(pageUrl);

    const doc =
      pageUrl === startUrl ? firstDoc : await fetchHtmlDocument(pageUrl);
    const pageProducts = await extractProductsFromPage(doc, pageUrl);
    products.push(...pageProducts);
    appendProductsToCsv(pageProducts);
    console.log(
      `Scraped page ${pageNumber}/${pagination.totalPages}: ${pageProducts.length} product(s).`,
    );
  }

  return products;
}

(async () => {
  try {
    const products = await scrapeKimaTechAlexProducts(
      "https://kimatechalex.com/shop/",
    );
    console.log(`Done. Total: ${products.length} product(s) saved to ${CSV_FILENAME}.`);
    console.table(
      products.map((p) => ({
        Name: p.englishName || p.arabicName,
        PricePerGram: p.pricePerGram ? `${p.pricePerGram} ${p.currency}/g` : "N/A",
        Sizes: p.sizes || "N/A",
        Stock: p.stock || "N/A",
        SKU: p.sku,
      })),
    );
  } catch (error) {
    console.error("Scraping failed:", error);
  }
})();
