/** Browser script, part 10: joining from a link, a camera or a QR picture. */
export const QR_SCRIPT = String.raw`
let qrStream = null;
let qrScanRaf = 0;

function stopQrCamera() {
  if (qrScanRaf) {
    cancelAnimationFrame(qrScanRaf);
    qrScanRaf = 0;
  }
  if (qrStream) {
    qrStream.getTracks().forEach((t) => t.stop());
    qrStream = null;
  }
  const video = byId("qrVideo");
  if (video) {
    video.srcObject = null;
    video.style.display = "none";
  }
  const reticle = byId("cameraReticle");
  if (reticle) reticle.style.display = "none";
  const ph = byId("cameraPlaceholder");
  if (ph) ph.style.display = "block";
  const btn = byId("btnStartCamera");
  if (btn) btn.textContent = "הפעל מצלמה";
}

function setJoinTab(mode) {
  const isScan = mode === "scan";
  byId("tabPasteLink").classList.toggle("active", !isScan);
  byId("tabScanQr").classList.toggle("active", isScan);
  byId("tabPasteLink").setAttribute("aria-pressed", String(!isScan));
  byId("tabScanQr").setAttribute("aria-pressed", String(isScan));
  byId("joinPastePane").style.display = isScan ? "none" : "flex";
  byId("joinScanPane").style.display = isScan ? "flex" : "none";
  if (!isScan) {
    stopQrCamera();
    setTimeout(() => byId("joinLinkInput").focus(), 40);
  }
}

function handleDecodedQr(rawValue) {
  const val = String(rawValue || "").trim();
  if (!val) return false;
  stopQrCamera();
  byId("joinLinkInput").value = val;
  setJoinTab("paste");
  byId("scanStatus").textContent = "";
  showToast("קוד QR זוהה! בדוק את הקישור ולחץ התחבר עכשיו.");
  return true;
}

async function startQrCamera() {
  if (qrStream) {
    stopQrCamera();
    return;
  }
  const statusEl = byId("scanStatus");
  statusEl.textContent = "מבקש גישה למצלמה...";
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("הדפדפן לא תומך במצלמה — אפשר להעלות תמונת QR במקום.");
    }
    qrStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
    if (!joinModal.classList.contains("open")) {
      // The dialog was closed while the browser asked for permission.
      stopQrCamera();
      return;
    }
    const video = byId("qrVideo");
    video.srcObject = qrStream;
    await video.play();
    video.style.display = "block";
    byId("cameraReticle").style.display = "block";
    byId("cameraPlaceholder").style.display = "none";
    byId("btnStartCamera").textContent = "כבה מצלמה";
    statusEl.textContent = "כוון את קוד ה-QR לתוך המסגרת";

    const canvas = byId("qrCanvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const nativeDetector =
      typeof window.BarcodeDetector === "function"
        ? new window.BarcodeDetector({ formats: ["qr_code"] })
        : null;

    const tick = async () => {
      if (!qrStream) return;
      if (video.readyState === video.HAVE_ENOUGH_DATA) {
        try {
          if (nativeDetector) {
            const codes = await nativeDetector.detect(video);
            if (codes.length > 0 && codes[0].rawValue) {
              if (handleDecodedQr(codes[0].rawValue)) return;
            }
          } else if (typeof window.jsQR === "function" && ctx) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = window.jsQR(imgData.data, imgData.width, imgData.height);
            if (decoded && decoded.data) {
              if (handleDecodedQr(decoded.data)) return;
            }
          }
        } catch {}
      }
      qrScanRaf = requestAnimationFrame(tick);
    };
    qrScanRaf = requestAnimationFrame(tick);
  } catch (err) {
    stopQrCamera();
    statusEl.textContent = "לא ניתן לפתוח מצלמה: " + (err.message || err);
  }
}

byId("tabPasteLink").onclick = () => setJoinTab("paste");
byId("tabScanQr").onclick = () => setJoinTab("scan");
byId("btnStartCamera").onclick = () => void startQrCamera();
byId("btnUploadQr").onclick = () => byId("qrFileInput").click();
byId("qrFileInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const img = new Image();
  const objUrl = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(objUrl);
    const canvas = byId("qrCanvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = typeof window.jsQR === "function"
      ? window.jsQR(imgData.data, imgData.width, imgData.height)
      : null;
    if (decoded && decoded.data) {
      handleDecodedQr(decoded.data);
    } else {
      byId("scanStatus").textContent = "לא זוהה קוד QR בתמונה שהועלתה.";
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(objUrl);
    byId("scanStatus").textContent = "הקובץ הזה לא נפתח כתמונה";
  };
  img.src = objUrl;
});
`;
