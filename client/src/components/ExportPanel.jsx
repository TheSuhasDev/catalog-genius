import { useEffect, useState } from "react";
import JSZip from "jszip";
import { toPng } from "html-to-image";
import { Archive, FileSpreadsheet, Info, Share2 } from "lucide-react";
import { getExportTemplates, getExportUrl } from "../api.js";

export default function ExportPanel({ product, trustCardRefs }) {
  const [zipping, setZipping] = useState(false);
  const [zipError, setZipError] = useState("");
  const [templates, setTemplates] = useState([]);

  useEffect(() => {
    getExportTemplates()
      .then((res) => setTemplates(res?.templates || []))
      .catch(() => {});
  }, []);

  const listings = Array.isArray(product?.listings) ? product.listings : [];
  const hasListings = listings.length > 0;
  const enDoc = listings.find((l) => l.lang === "en") || listings[0];
  const trustCards = Array.isArray(product?.trustCards) ? product.trustCards : [];
  const primaryVerifyUrl =
    trustCards[0]?.verifyUrl ||
    (trustCards[0]?.publicId && typeof window !== "undefined"
      ? `${window.location.origin}/verify/${trustCards[0].publicId}`
      : "");

  const whatsappText = enDoc
    ? [
        enDoc.title,
        ...(Array.isArray(enDoc.bullets) ? enDoc.bullets.slice(0, 3).map((b) => `• ${b}`) : []),
        primaryVerifyUrl ? `Verify Trust Card: ${primaryVerifyUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const whatsappHref = whatsappText
    ? `https://wa.me/?text=${encodeURIComponent(whatsappText)}`
    : undefined;
  const disabledReason = "Disabled because no listing has been generated for this product yet.";

  async function handleDownloadPackZip() {
    if (!product?._id || !hasListings) return;
    setZipping(true);
    setZipError("");
    try {
      const zip = new JSZip();

      // 1. Fetch CSV, WooCommerce CSV, Shopify CSV
      const targets = ["csv", "woocommerce", "shopify"];
      await Promise.all(
        targets.map(async (t) => {
          const resp = await fetch(getExportUrl(product._id, t));
          if (resp.ok) {
            const text = await resp.text();
            zip.file(`exports/${t}.csv`, text);
          }
        })
      );

      // 2. Include structured JSON backup
      zip.file(
        "listing.json",
        JSON.stringify(
          {
            productId: product._id,
            category: product.category,
            facts: product.facts || [],
            listings,
            trustCards: product.trustCards || [],
          },
          null,
          2
        )
      );

      // 3. Fetch product output & input images
      const images = Array.isArray(product.images) ? product.images : [];
      for (let i = 0; i < images.length; i += 1) {
        const img = images[i];
        if (!img?.url) continue;
        try {
          const r = await fetch(img.url);
          if (r.ok) {
            const blob = await r.blob();
            zip.file(`images/${img.role || "image"}_${i + 1}.png`, blob);
          }
        } catch {
          // Skip remote fetch issues cleanly
        }
      }

      // 4. Render Trust Card PNGs if mounted in DOM
      const nodes = Array.isArray(trustCardRefs?.current) ? trustCardRefs.current : [];
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        if (!node) continue;
        try {
          const dataUrl = await toPng(node, { cacheBust: true, backgroundColor: "#2a211d" });
          const b64 = dataUrl.split(",")[1];
          if (b64) {
            zip.file(`trust-cards/trust-card-${i + 1}.png`, b64, { base64: true });
          }
        } catch {
          // Ignore tainted node cleanly
        }
      }

      const content = await zip.generateAsync({ type: "blob" });
      const objUrl = URL.createObjectURL(content);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `catalog-genius-${product._id}-pack.zip`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      setZipError(err.message || "Could not assemble ZIP pack.");
    } finally {
      setZipping(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div className="cg-head-with-icon">
          <h2>Export marketplace files</h2>
          <span
            className="cg-info-tip"
            title="Downloads UTF-8 BOM spreadsheets and complete ZIP packs (images, CSVs, listing JSON & Trust Card PNGs)."
            aria-label="Export details"
          >
            <Info size={14} aria-hidden="true" />
          </span>
        </div>
      </div>

      <div className="export-grid">
        <a
          href={hasListings ? getExportUrl(product._id, "csv") : undefined}
          download={`catalog-genius-${product._id}-csv.csv`}
          className={`btn btn-secondary cg-export-btn ${!hasListings ? "btn-disabled" : ""}`}
          aria-disabled={!hasListings}
          title={!hasListings ? disabledReason : "Download multilingual tabular CSV (EN/HI/KN)"}
          onClick={(e) => {
            if (!hasListings) e.preventDefault();
          }}
        >
          <FileSpreadsheet size={14} aria-hidden="true" />
          <span>Generic CSV</span>
        </a>

        <a
          href={hasListings ? getExportUrl(product._id, "woocommerce") : undefined}
          download={`catalog-genius-${product._id}-woocommerce.csv`}
          className={`btn btn-secondary cg-export-btn ${!hasListings ? "btn-disabled" : ""}`}
          aria-disabled={!hasListings}
          title={!hasListings ? disabledReason : "Download WooCommerce product import CSV"}
          onClick={(e) => {
            if (!hasListings) e.preventDefault();
          }}
        >
          <FileSpreadsheet size={14} aria-hidden="true" />
          <span>WooCommerce CSV</span>
        </a>

        <a
          href={hasListings ? getExportUrl(product._id, "shopify") : undefined}
          download={`catalog-genius-${product._id}-shopify.csv`}
          className={`btn btn-secondary cg-export-btn ${!hasListings ? "btn-disabled" : ""}`}
          aria-disabled={!hasListings}
          title={!hasListings ? disabledReason : "Download Shopify admin product import CSV"}
          onClick={(e) => {
            if (!hasListings) e.preventDefault();
          }}
        >
          <FileSpreadsheet size={14} aria-hidden="true" />
          <span>Shopify CSV</span>
        </a>

        <button
          type="button"
          className="btn btn-primary cg-export-btn"
          disabled={!hasListings || zipping}
          title={!hasListings ? disabledReason : "Bundle images, CSVs, and Trust Cards in one ZIP"}
          onClick={handleDownloadPackZip}
        >
          <Archive size={14} aria-hidden="true" />
          <span>{zipping ? "Building ZIP..." : "Download listing pack (zip)"}</span>
        </button>

        {whatsappHref && (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="btn btn-secondary cg-export-btn"
            title="Share listing title, key bullets, and public verify link on WhatsApp"
          >
            <Share2 size={14} aria-hidden="true" />
            <span>Share on WhatsApp</span>
          </a>
        )}
      </div>

      {templates.length > 0 && (
        <div className="templates-box">
          <div className="templates-head">
            <strong>Marketplace presets</strong>
            <span className="muted-line">
              Starter template. Check against the marketplace&apos;s current upload sheet before use.
            </span>
          </div>
          <div className="export-grid">
            {templates.map((tpl) => (
              <a
                key={tpl.id}
                href={hasListings ? getExportUrl(product._id, "template", tpl.id) : undefined}
                download={`catalog-genius-${product._id}-${tpl.id}.csv`}
                className={`btn btn-secondary btn-sm ${!hasListings ? "btn-disabled" : ""}`}
                aria-disabled={!hasListings}
                title={tpl.disclaimer || "Starter template"}
                onClick={(e) => {
                  if (!hasListings) e.preventDefault();
                }}
              >
                {tpl.name}
              </a>
            ))}
          </div>
        </div>
      )}

      {!hasListings && <p className="muted-line" style={{ marginTop: "0.65rem" }}>{disabledReason}</p>}
      {zipError && <p className="row-error">{zipError}</p>}
    </section>
  );
}
