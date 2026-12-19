// Sinov uchun Azure Face UI SDK o'rnini bosuvchi komponent. Haqiqiy SDK kabi
// <azure-ai-vision-face-ui> elementini e'lon qiladi: kameradan bitta kadr olib,
// soxta Azure serveriga yuboradi. FAQAT sinovlar uchun.
class StubFaceLivenessDetector extends HTMLElement {
  async start(token) {
    const [, base] = String(token).split('|');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true });
    } catch {
      throw { livenessError: 'CameraPermissionDenied', recognitionError: 'None' };
    }
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      this.appendChild(video);
      await video.play();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      const res = await fetch(`${base}/mock/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: blob,
      });
      if (!res.ok) throw { livenessError: 'NoFaceDetected', recognitionError: 'None' };
      const { digest } = await res.json();
      return { resultId: 'stub', digest };
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }
}
customElements.define('azure-ai-vision-face-ui', StubFaceLivenessDetector);
