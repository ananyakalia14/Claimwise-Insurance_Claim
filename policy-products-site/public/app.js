const dialog = document.querySelector("#overview");
const title = document.querySelector("#modal-title");
document.querySelectorAll("[data-product]").forEach(button => button.addEventListener("click", () => {
  title.textContent = button.dataset.product;
  dialog.showModal();
}));
document.querySelectorAll(".close, .close-action").forEach(button => button.addEventListener("click", () => dialog.close()));
dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
