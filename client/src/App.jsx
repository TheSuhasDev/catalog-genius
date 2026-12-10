import { useEffect, useRef, useState } from "react";
import {
  createProduct,
  getJob,
  getProduct,
  regenerateProductListing,
  retryListingLanguage,
  updateProductFact,
} from "./api.js";
import ListingUploadForm from "./components/ListingUploadForm.jsx";
import JobProgress from "./components/JobProgress.jsx";
import FactsTable from "./components/FactsTable.jsx";
import ListingResults from "./components/ListingResults.jsx";
import CheckImagePage from "./components/CheckImagePage.jsx";
import VerifyPage from "./components/VerifyPage.jsx";
import CostPanel from "./components/CostPanel.jsx";

const POLL_INTERVAL_MS = 1500;

export default function App() {
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname : "/"
  );
  const [images, setImages] = useState([]);
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState("idle"); // idle | submitting | polling | ready | error
  const [jobId, setJobId] = useState(null);
  const [productId, setProductId] = useState(null);
  const [jobState, setJobState] = useState({ stage: "queued", progress: 0, error: null });
  const [product, setProduct] = useState(null);
  const [submitError, setSubmitError] = useState("");
  const [regenerating, setRegenerating] = useState(false);

  const imagesRef = useRef(images);
  imagesRef.current = images;

  useEffect(() => {
    function onPopState() {
      setPathname(window.location.pathname);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function navigate(targetPath) {
    if (window.location.pathname === targetPath) return;
    window.history.pushState({}, "", targetPath);
    setPathname(targetPath);
  }

  const verifyMatch = pathname.match(/^\/verify\/([^/]+)$/);
  if (verifyMatch) {
    return <VerifyPage publicId={decodeURIComponent(verifyMatch[1])} />;
  }

  const isCheckRoute = pathname === "/check";

  useEffect(() => {
    return () => {
      for (const item of imagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== "polling" || !jobId) return undefined;

    let cancelled = false;
    let timerId = null;

    async function pollOnce() {
      try {
        const job = await getJob(jobId);
        if (cancelled) return;

        setJobState({
          stage: job.stage || "queued",
          progress: job.progress ?? 0,
          error: job.error || null,
        });

        const isTerminalSuccess =
          job.status === "completed" ||
          job.status === "partial" ||
          job.stage === "completed" ||
          job.stage === "partial" ||
          job.progress === 100;

        if (job.status === "failed" || job.stage === "failed") {
          setPhase("error");
          return;
        }

        if (isTerminalSuccess) {
          const loadedProduct = await getProduct(productId || job.productId);
          if (cancelled) return;
          setProduct(loadedProduct);
          setPhase("ready");
          return;
        }

        timerId = window.setTimeout(pollOnce, POLL_INTERVAL_MS);
      } catch (err) {
        if (cancelled) return;
        setJobState((prev) => ({
          ...prev,
          error: err.message || "Failed to check job status.",
        }));
        setPhase("error");
      }
    }

    timerId = window.setTimeout(pollOnce, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [phase, jobId, productId]);

  function handleAddImages(newFiles) {
    const items = newFiles.map((file) => ({
      id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setImages((prev) => [...prev, ...items]);
  }

  function handleRemoveImage(id) {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }

  async function handleSubmit() {
    setSubmitError("");
    setProduct(null);
    setJobId(null);
    setProductId(null);
    setJobState({ stage: "queued", progress: 0, error: null });
    setPhase("submitting");

    try {
      const result = await createProduct({
        files: images.map((item) => item.file),
        description,
      });
      setProductId(result.productId);
      setJobId(result.jobId);
      setPhase("polling");
    } catch (err) {
      setSubmitError(err.message || "Failed to create listing.");
      setPhase("error");
    }
  }

  async function handleSaveFact(key, value, autoRegenerate = false) {
    if (!productId) return;
    await updateProductFact(productId, key, value, "seller");
    if (autoRegenerate) {
      setRegenerating(true);
      try {
        await regenerateProductListing(productId);
      } finally {
        setRegenerating(false);
      }
    }
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleRegenerateListing() {
    if (!productId) return;
    setRegenerating(true);
    try {
      await regenerateProductListing(productId);
      const refreshed = await getProduct(productId);
      setProduct(refreshed);
    } finally {
      setRegenerating(false);
    }
  }

  async function handleRetryLanguage(listingOrProductId, lang) {
    if (!productId) return;
    await retryListingLanguage(listingOrProductId || productId, lang);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
    if ((refreshed.failed_languages || []).length === 0) {
      setJobState((prev) => ({ ...prev, error: null }));
    }
  }

  function handleStartOver() {
    for (const item of images) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setImages([]);
    setDescription("");
    setPhase("idle");
    setJobId(null);
    setProductId(null);
    setJobState({ stage: "queued", progress: 0, error: null });
    setProduct(null);
    setSubmitError("");
  }

  const canReset =
    images.length > 0 ||
    description.length > 0 ||
    phase !== "idle";

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>{isCheckRoute ? "Check any image" : "Create listing"}</h1>
          <p className="subtitle">
            {isCheckRoute
              ? "Inspect any product image for AI generation probability, region heatmap, and EXIF metadata."
              : "Upload product photos or a description to extract structured catalog facts and verified listings."}
          </p>
        </div>
        <div className="header-actions">
          <nav className="top-nav" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-tab ${!isCheckRoute ? "active" : ""}`}
              onClick={() => navigate("/")}
            >
              Create listing
            </button>
            <button
              type="button"
              className={`nav-tab ${isCheckRoute ? "active" : ""}`}
              onClick={() => navigate("/check")}
            >
              Check any image
            </button>
          </nav>
          {!isCheckRoute && canReset && (
            <button type="button" className="btn btn-secondary" onClick={handleStartOver}>
              Start over
            </button>
          )}
        </div>
      </header>

      <main className="page-body">
        {isCheckRoute ? (
          <CheckImagePage />
        ) : (
          <>
            <ListingUploadForm
              images={images}
              description={description}
              isSubmitting={phase === "submitting"}
              disabled={phase === "polling" || phase === "ready"}
              onAddImages={handleAddImages}
              onRemoveImage={handleRemoveImage}
              onDescriptionChange={setDescription}
              onSubmit={handleSubmit}
            />

            {(phase === "submitting" || phase === "polling" || (phase === "error" && !submitError)) && (
              <JobProgress
                stage={phase === "submitting" ? "uploading" : jobState.stage}
                progress={phase === "submitting" ? 5 : jobState.progress}
                error={jobState.error}
                isPolling={phase === "polling"}
                onRetry={handleSubmit}
              />
            )}

            {phase === "error" && submitError && (
              <section className="card error-banner" role="alert">
                <span className="error-text">{submitError}</span>
                <button type="button" className="btn btn-secondary" onClick={handleSubmit}>
                  Try again
                </button>
              </section>
            )}

            {phase === "ready" && product && (
              <div className="results-grid">
                <FactsTable
                  product={product}
                  onSaveFact={handleSaveFact}
                  onRegenerateListing={handleRegenerateListing}
                  regenerating={regenerating}
                />
                <ListingResults
                  product={product}
                  jobError={jobState.error}
                  onRetryLanguage={handleRetryLanguage}
                />
              </div>
            )}

            <CostPanel refreshKey={phase === "ready" ? productId || 1 : 0} />
          </>
        )}
      </main>
    </div>
  );
}
