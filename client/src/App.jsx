import { useEffect, useRef, useState } from "react";
import { createProduct, getJob, getProduct, updateProductFact } from "./api.js";
import ListingUploadForm from "./components/ListingUploadForm.jsx";
import JobProgress from "./components/JobProgress.jsx";
import FactsTable from "./components/FactsTable.jsx";

const POLL_INTERVAL_MS = 1500;

export default function App() {
  const [images, setImages] = useState([]);
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState("idle"); // idle | submitting | polling | ready | error
  const [jobId, setJobId] = useState(null);
  const [productId, setProductId] = useState(null);
  const [jobState, setJobState] = useState({ stage: "queued", progress: 0, error: null });
  const [product, setProduct] = useState(null);
  const [submitError, setSubmitError] = useState("");

  const imagesRef = useRef(images);
  imagesRef.current = images;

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

        if (job.error || job.stage === "failed") {
          setPhase("error");
          return;
        }

        if (job.stage === "completed" || job.progress === 100) {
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

  async function handleSaveFact(key, value) {
    if (!productId) return;
    await updateProductFact(productId, key, value);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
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
          <h1>Create listing</h1>
          <p className="subtitle">
            Upload product photos or a description to extract structured catalog facts.
          </p>
        </div>
        {canReset && (
          <button type="button" className="btn btn-secondary" onClick={handleStartOver}>
            Start over
          </button>
        )}
      </header>

      <main className="page-body">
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
          <FactsTable product={product} onSaveFact={handleSaveFact} />
        )}
      </main>
    </div>
  );
}
