import { useEffect, useRef, useState } from "react";
import {
  compareGenericAi,
  createProduct,
  deleteMyData,
  generateImageVariants,
  getAuthMe,
  getJob,
  getProduct,
  loginAccount,
  patchListing,
  refineProduct,
  regenerateProductImage,
  regenerateProductListing,
  rerunFidelity,
  retryListingLanguage,
  selectImageVariant,
  setStoredToken,
  updateProductFact,
} from "./api.js";
import { analyzePhotoQuality } from "./utils/photoPrecheck.js";
import ListingUploadForm from "./components/ListingUploadForm.jsx";
import JobProgress from "./components/JobProgress.jsx";
import ResultsWorkspace from "./components/ResultsWorkspace.jsx";
import MyListingsPage from "./components/MyListingsPage.jsx";
import BatchPage from "./components/BatchPage.jsx";
import CheckImagePage from "./components/CheckImagePage.jsx";
import VerifyPage from "./components/VerifyPage.jsx";
import CostPanel from "./components/CostPanel.jsx";
import AccountBar from "./components/AccountBar.jsx";

const POLL_INTERVAL_MS = 1200;

export default function App() {
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname : "/"
  );
  const [images, setImages] = useState([]);
  const [description, setDescription] = useState("");
  const [forceDriftTest, setForceDriftTest] = useState(false);
  const [phase, setPhase] = useState("idle"); // idle | submitting | polling | ready | error
  const [jobId, setJobId] = useState(null);
  const [productId, setProductId] = useState(null);
  const [jobState, setJobState] = useState({ stage: "queued", progress: 0, steps: [], error: null });
  const [product, setProduct] = useState(null);
  const [submitError, setSubmitError] = useState("");
  const [regenerating, setRegenerating] = useState(false);
  const [regeneratingImage, setRegeneratingImage] = useState(false);
  const [user, setUser] = useState(null);

  useEffect(() => {
    getAuthMe()
      .then((res) => setUser(res?.user || null))
      .catch(() => {});
  }, []);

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
  const isMyListingsRoute = pathname === "/my-listings";
  const isBatchRoute = pathname === "/batch";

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
    let lastBranchSig = "";

    async function pollOnce() {
      try {
        const job = await getJob(jobId);
        if (cancelled) return;

        setJobState({
          stage: job.stage || "queued",
          progress: job.progress ?? 0,
          steps: Array.isArray(job.steps) ? job.steps : [],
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

        const pid = productId || job.productId;
        const rb = job.readyBranches || {};
        const branchSig = `${Boolean(rb.facts)}-${Boolean(rb.image)}-${Boolean(rb.listing)}`;

        if (isTerminalSuccess) {
          const loadedProduct = await getProduct(pid);
          if (cancelled) return;
          setProduct(loadedProduct);
          setPhase("ready");
          return;
        }

        if (pid && (rb.facts || rb.image || rb.listing) && branchSig !== lastBranchSig) {
          lastBranchSig = branchSig;
          try {
            const partialProduct = await getProduct(pid);
            if (!cancelled) setProduct(partialProduct);
          } catch {
            // Keep polling even if transient partial read fails
          }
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

  useEffect(() => {
    const pid = product?._id || productId;
    const ts = product?.translation_status || {};
    const anyPending = ts.hi === "pending" || ts.kn === "pending";
    if (phase !== "ready" || !pid || !anyPending) return undefined;

    let cancelled = false;
    const startedAt = Date.now();
    let timerId = null;

    async function refreshTranslations() {
      if (cancelled || Date.now() - startedAt > 65_000) return;
      try {
        const updated = await getProduct(pid);
        if (cancelled || !updated) return;
        setProduct(updated);
        const nextTs = updated.translation_status || {};
        if (nextTs.hi === "pending" || nextTs.kn === "pending") {
          timerId = window.setTimeout(refreshTranslations, 1500);
        }
      } catch {
        if (!cancelled) {
          timerId = window.setTimeout(refreshTranslations, 2500);
        }
      }
    }

    timerId = window.setTimeout(refreshTranslations, 1500);
    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [phase, product?._id, product?.translation_status?.hi, product?.translation_status?.kn, productId]);

  async function handleAddImages(newFiles) {
    const items = newFiles.map((file) => ({
      id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
      file,
      previewUrl: URL.createObjectURL(file),
      width: 0,
      height: 0,
      tips: [],
    }));
    setImages((prev) => [...prev, ...items]);

    for (const item of items) {
      analyzePhotoQuality(item.file).then((meta) => {
        setImages((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, width: meta.width, height: meta.height, tips: meta.tips }
              : x
          )
        );
      });
    }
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
    setJobState({ stage: "queued", progress: 0, steps: [], error: null });
    setPhase("submitting");

    try {
      const result = await createProduct({
        files: images.map((item) => item.file),
        description,
        forceDriftTest,
      });
      setProductId(result.productId);
      setJobId(result.jobId);
      setPhase("polling");
      refreshUserQuota();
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

  async function refreshUserQuota() {
    try {
      const me = await getAuthMe();
      setUser(me?.user || null);
    } catch {
      // Ignore transient auth check failures
    }
  }

  async function handleLogin(email) {
    const data = await loginAccount(email);
    setUser(data?.user || null);
  }

  function handleLogout() {
    setStoredToken("");
    setUser(null);
  }

  async function handleDeleteMyData() {
    await deleteMyData();
    setUser(null);
    handleStartOver();
  }

  async function handleRerunFidelity() {
    if (!productId) return;
    await rerunFidelity(productId);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleApprove(target = "all") {
    if (!productId) return;
    await refineProduct(productId, { approve: true, target });
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleRefine(payload) {
    if (!productId) return null;
    const res = await refineProduct(productId, payload);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
    return res;
  }

  async function handleCompareGeneric() {
    if (!productId) return;
    await compareGenericAi(productId);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleGenerateVariants() {
    if (!productId) return;
    await generateImageVariants(productId);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleSelectVariant(imageId) {
    if (!productId) return;
    await selectImageVariant(productId, imageId);
    const refreshed = await getProduct(productId);
    setProduct(refreshed);
  }

  async function handleRegenerateImage(style = "studio_white") {
    if (!productId) return;
    setRegeneratingImage(true);
    try {
      await regenerateProductImage(productId, style);
      const refreshed = await getProduct(productId);
      setProduct(refreshed);
    } finally {
      setRegeneratingImage(false);
    }
  }

  async function handleSaveListingEdit(listingId, updates) {
    await patchListing(listingId, updates);
    if (productId) {
      const refreshed = await getProduct(productId);
      setProduct(refreshed);
    }
  }

  async function handleOpenSavedProduct(savedProductId) {
    setSubmitError("");
    setJobId(null);
    setProductId(savedProductId);
    setJobState({ stage: "completed", progress: 100, steps: [], error: null });
    navigate("/");
    try {
      const loaded = await getProduct(savedProductId);
      setProduct(loaded);
      setPhase("ready");
    } catch (err) {
      setSubmitError(err.message || "Failed to open listing.");
      setPhase("error");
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
    setJobState({ stage: "queued", progress: 0, steps: [], error: null });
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
          <h1>
            {isCheckRoute
              ? "Check any image"
              : isMyListingsRoute
              ? "My listings"
              : isBatchRoute
              ? "Batch upload"
              : "Create listing"}
          </h1>
          <p className="subtitle">
            {isCheckRoute
              ? "Inspect any product image for AI generation probability, region heatmap, and EXIF signals."
              : isMyListingsRoute
              ? "Reopen generated products, review audit scores, and download updated packs."
              : isBatchRoute
              ? "Queue up to 10 SKU descriptions through BullMQ and export one combined CSV."
              : "Upload product photos or a description to extract structured catalog facts and verified listings."}
          </p>
        </div>
        <div className="header-actions">
          <nav className="top-nav" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-tab ${!isCheckRoute && !isMyListingsRoute && !isBatchRoute ? "active" : ""}`}
              onClick={() => navigate("/")}
            >
              Create listing
            </button>
            <button
              type="button"
              className={`nav-tab ${isBatchRoute ? "active" : ""}`}
              onClick={() => navigate("/batch")}
            >
              Batch (≤10)
            </button>
            <button
              type="button"
              className={`nav-tab ${isMyListingsRoute ? "active" : ""}`}
              onClick={() => navigate("/my-listings")}
            >
              My listings
            </button>
            <button
              type="button"
              className={`nav-tab ${isCheckRoute ? "active" : ""}`}
              onClick={() => navigate("/check")}
            >
              Check any image
            </button>
          </nav>
          {!isCheckRoute && !isMyListingsRoute && !isBatchRoute && canReset && (
            <button type="button" className="btn btn-secondary" onClick={handleStartOver}>
              Start over
            </button>
          )}
          <AccountBar
            user={user}
            onLogin={handleLogin}
            onLogout={handleLogout}
            onDeleteMyData={handleDeleteMyData}
          />
        </div>
      </header>

      <main className="page-body">
        {isCheckRoute ? (
          <CheckImagePage />
        ) : isBatchRoute ? (
          <BatchPage onOpenProduct={handleOpenSavedProduct} />
        ) : isMyListingsRoute ? (
          <MyListingsPage user={user} onOpenProduct={handleOpenSavedProduct} />
        ) : (
          <>
            <ListingUploadForm
              images={images}
              description={description}
              forceDriftTest={forceDriftTest}
              isSubmitting={phase === "submitting"}
              disabled={phase === "polling" || phase === "ready"}
              onAddImages={handleAddImages}
              onRemoveImage={handleRemoveImage}
              onDescriptionChange={setDescription}
              onToggleForceDrift={setForceDriftTest}
              onSubmit={handleSubmit}
            />

            {(phase === "submitting" || phase === "polling" || (phase === "error" && !submitError)) && (
              <JobProgress
                stage={phase === "submitting" ? "uploading" : jobState.stage}
                progress={phase === "submitting" ? 5 : jobState.progress}
                steps={jobState.steps}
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

            {(phase === "ready" || phase === "polling") && product && (
              <ResultsWorkspace
                product={product}
                jobError={jobState.error}
                isGenerating={phase === "polling"}
                onSaveFact={handleSaveFact}
                onRegenerateListing={handleRegenerateListing}
                onRegenerateImage={handleRegenerateImage}
                onRerunFidelity={handleRerunFidelity}
                onCompareGeneric={handleCompareGeneric}
                onGenerateVariants={handleGenerateVariants}
                onSelectVariant={handleSelectVariant}
                onApprove={handleApprove}
                onRefine={handleRefine}
                onRetryLanguage={handleRetryLanguage}
                onSaveListingEdit={handleSaveListingEdit}
                regeneratingListing={regenerating}
                regeneratingImage={regeneratingImage}
              />
            )}

            <CostPanel refreshKey={phase === "ready" ? productId || 1 : 0} />
          </>
        )}
      </main>
    </div>
  );
}
