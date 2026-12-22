const products = [
  { id: 'health', category: 'health', title: 'Health cover', icon: '✚', summary: 'Explore health policy information, including hospital cover, key limits, waiting periods, and eligibility.', term: 'ClaimWise · details pending' },
  { id: 'life', category: 'life', title: 'Life cover', icon: '✳', summary: 'Explore protection options, beneficiaries, term choices, and policy exclusions.', term: 'ClaimWise · details pending' },
  { id: 'motor', category: 'motor', title: 'Motor cover', icon: '⌁', summary: 'Explore vehicle protection, add-ons, deductibles, and claim requirements.', term: 'ClaimWise · details pending' },
];

const grid = document.querySelector('#product-grid');
const dialog = document.querySelector('#product-dialog');

function renderProducts(filter = 'all') {
  const visible = products.filter((product) => filter === 'all' || product.category === filter);
  grid.innerHTML = visible.map((product) => `
    <article class="product-card">
      <div class="product-top"><span class="product-icon" aria-hidden="true">${product.icon}</span><span class="category-tag">${product.category}</span></div>
      <h3>${product.title}</h3>
      <p>${product.summary}</p>
      <div class="product-footer"><span>${product.term}</span><button type="button" data-product="${product.id}">View details <span aria-hidden="true">↗</span></button></div>
    </article>`).join('');
  grid.querySelectorAll('[data-product]').forEach((button) => {
    button.addEventListener('click', () => showProduct(button.dataset.product));
  });
}

function showProduct(id) {
  const product = products.find((item) => item.id === id);
  if (!product) return;
  document.querySelector('#dialog-category').textContent = `ClaimWise · ${product.category} product`;
  document.querySelector('#dialog-title').textContent = product.title;
  document.querySelector('#dialog-description').textContent = product.summary;
  dialog.showModal();
}

document.querySelectorAll('[data-filter]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach((item) => item.classList.remove('active'));
    button.classList.add('active');
    renderProducts(button.dataset.filter);
  });
});

document.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});
renderProducts();

