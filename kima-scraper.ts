import * as fs from "fs";
import { JSDOM } from "jsdom";
import { resolve } from "path";

interface Product {
  arabicName: string;
  englishName: string;
  pricePerGram: string;
  currency: string;
  weightGrams: string;
  productUrl: string;
  imageUrl: string;
  sku: string;
  category: string;
  availability: string;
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
  "weightGrams",
  "productUrl",
  "imageUrl",
  "sku",
  "category",
  "availability",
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

function extractWeightFromVariation(variation: ProductVariation): number | null {
  if (variation.weight && variation.weight_unit) {
    const value = parseFloat(variation.weight);
    if (Number.isFinite(value) && value > 0) {
      const unit = variation.weight_unit.toLowerCase();
      if (unit === "kg") return value * 1000;
      if (unit === "g" || unit === "gm") return value;
      if (unit === "lb" || unit === "lbs") return value * 453.592;
      if (unit === "oz") return value * 28.3495;
      return value;
    }
  }

  if (variation.attributes) {
    const values = Object.values(variation.attributes).join(" ");
    return extractWeightGrams(values);
  }

  return null;
}

function parsePriceNumber(priceStr: string): number | null {
  const cleaned = priceStr.replace(/[^\d.,\-]/g, " ");
  const tokens = cleaned.split(/[\s,]+/).filter(Boolean);
  for (const token of tokens) {
    const value = parseFloat(token.replace(",", "."));
    if (Number.isFinite(value) && value > 0) {
      return value;
    }
  }
  return null;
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

  const extractVariationAvailability = (
    variation: ProductVariation,
  ): string => {
    if (!variation.availability_html) return "";
    return cleanText(
      parseHtml(variation.availability_html).body.textContent || "",
    );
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
      const sku = cleanText(
        doc.querySelector(".sku")?.textContent ||
          doc.querySelector("[itemprop='sku']")?.textContent ||
          "",
      );
      const availability = cleanText(
        doc.querySelector(".stock")?.textContent ||
          doc.querySelector(".availability")?.textContent ||
          "",
      );
      const category = cleanText(
        [...doc.querySelectorAll(".posted_in a, .product_meta a[rel='tag']")]
          .map((link) => link.textContent)
          .join(", "),
      );
      const description = cleanText(
        doc.querySelector(".woocommerce-product-details__short-description")
          ?.textContent ||
          doc.querySelector("#tab-description")?.textContent ||
          doc.querySelector(".woocommerce-Tabs-panel--description")
            ?.textContent ||
          "",
      );

      const weightFromPage = extractWeightGrams(
        `${product.englishName} ${product.arabicName} ${description}`,
      );
      const weightGrams = product.weightGrams
        ? Number(product.weightGrams)
        : weightFromPage;
      const priceValue = parsePriceNumber(product.pricePerGram);
      const pricePerGram =
        weightGrams && priceValue
          ? (priceValue / weightGrams).toFixed(4)
          : product.pricePerGram;

      return {
        ...product,
        sku: product.sku || sku,
        category: product.category || category,
        availability: product.availability || availability,
        description,
        weightGrams: weightGrams ? String(weightGrams) : product.weightGrams,
        pricePerGram,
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

      const name = cleanText(
        titleLink?.textContent || titleLink?.getAttribute("aria-label") || "",
      );
      const { arabicName, englishName } = splitProductName(name);
      const variations = extractVariations(card);
      const { price, currency } = extractPrice(card);

      const variationSkus = variations
        .map((v) => cleanText(v.sku || ""))
        .filter(Boolean);
      const variationAvailability = variations
        .map(extractVariationAvailability)
        .filter(Boolean);

      const variationWeight = variations
        .map(extractWeightFromVariation)
        .find((w): w is number => w !== null && w > 0) || null;
      const nameWeight = extractWeightGrams(`${englishName} ${arabicName}`);
      const weightGrams = variationWeight || nameWeight;
      const priceValue = parsePriceNumber(price);
      const pricePerGram =
        weightGrams && priceValue
          ? (priceValue / weightGrams).toFixed(4)
          : price;

      const product: Product = {
        arabicName,
        englishName,
        pricePerGram,
        currency,
        weightGrams: weightGrams ? String(weightGrams) : "",
        productUrl,
        imageUrl: extractImageUrl(card, variations, pageUrl),
        sku: cleanText(
          card
            .querySelector("[data-product_sku]")
            ?.getAttribute("data-product_sku") ||
            [...new Set(variationSkus)].join(", "),
        ),
        category: cleanText(
          [...card.querySelectorAll(".wd-product-cats a, a[rel='tag']")]
            .map((link) => link.textContent)
            .join(", "),
        ),
        availability:
          cleanText([...new Set(variationAvailability)].join(", ")) ||
          (card.classList.contains("instock") ? "In stock" : ""),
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
        Weight: p.weightGrams ? `${p.weightGrams}g` : "N/A",
        SKU: p.sku,
      })),
    );
  } catch (error) {
    console.error("Scraping failed:", error);
  }
})();
