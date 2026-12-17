export function initGallery() {
  const mainButton = document.querySelector(".gallery-main");
  const mainImage = document.getElementById("gallery-image");
  const thumbs = [...document.querySelectorAll(".thumbs button")];
  const dialog = document.getElementById("lightbox");
  const lightboxImage = document.getElementById("lightbox-image");
  const caption = document.getElementById("lightbox-caption");
  if (!mainButton || !mainImage || !thumbs.length || !dialog || !lightboxImage) return;

  let index = 0;
  const show = (next) => {
    index = (next + thumbs.length) % thumbs.length;
    const thumb = thumbs[index];
    mainImage.src = thumb.dataset.full;
    mainImage.alt = thumb.dataset.alt || "";
    thumbs.forEach((button, buttonIndex) => {
      button.setAttribute("aria-current", buttonIndex === index ? "true" : "false");
    });
    lightboxImage.src = thumb.dataset.full;
    lightboxImage.alt = thumb.dataset.alt || "";
    if (caption) caption.textContent = thumb.dataset.alt || "";
  };

  thumbs.forEach((button, buttonIndex) => {
    button.addEventListener("click", () => show(buttonIndex));
  });
  mainButton.addEventListener("click", () => {
    show(index);
    if (typeof dialog.showModal === "function") dialog.showModal();
  });
  document.getElementById("lightbox-close")?.addEventListener("click", () => dialog.close());
  document.getElementById("lightbox-prev")?.addEventListener("click", () => show(index - 1));
  document.getElementById("lightbox-next")?.addEventListener("click", () => show(index + 1));
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") show(index + 1);
    if (event.key === "ArrowLeft") show(index - 1);
  });
}
