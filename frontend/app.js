const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const API_BASE =
  window.location.protocol === "file:" ? "http://127.0.0.1:8000" : "";

const assessForm = document.getElementById("assess-form");
const billFileInput = document.getElementById("bill-file");
const submitButton = document.getElementById("submit-btn");
const statusMessage = document.getElementById("status-message");
const resultSection = document.getElementById("result-section");
const assessmentOutput = document.getElementById("assessment-output");

function showStatus(text, type) {
  statusMessage.textContent = text;
  statusMessage.className = `status ${type}`;
}

function hideResult() {
  resultSection.classList.add("hidden");
  assessmentOutput.textContent = "";
}

function validateSelectedFile(file) {
  if (!file) {
    return "Please select a hospital bill PDF.";
  }
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return "Only PDF files are allowed.";
  }
  if (file.type && file.type !== "application/pdf") {
    return "Invalid file type. Please select a PDF file.";
  }
  if (file.size === 0) {
    return "The selected PDF file is empty.";
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return "PDF file exceeds the 20 MB size limit.";
  }
  return null;
}

async function handleFormSubmit(event) {
  event.preventDefault();
  hideResult();

  const selectedFile = billFileInput.files[0];
  const validationError = validateSelectedFile(selectedFile);
  if (validationError) {
    showStatus(validationError, "error");
    return;
  }

  const formData = new FormData();
  formData.append("file", selectedFile);

  submitButton.disabled = true;
  showStatus("Processing bill with ClaimWise... Please wait.", "loading");

  try {
    const response = await fetch(`${API_BASE}/api/assess`, {
      method: "POST",
      body: formData,
    });
    const data = await response.json();

    if (!response.ok || data.status !== "success") {
      showStatus(data.message || "Failed to assess the claim.", "error");
      return;
    }

    showStatus(data.message || "Claim assessment completed.", "success");
    assessmentOutput.textContent = data.assessment || "";
    resultSection.classList.remove("hidden");
  } catch (error) {
    showStatus("Could not connect to the ClaimWise backend.", "error");
  } finally {
    submitButton.disabled = false;
  }
}

assessForm.addEventListener("submit", handleFormSubmit);

const claimForm = document.getElementById("claim-form");
const registerClaimBtn = document.getElementById("register-claim-btn");
const claimFormStatus = document.getElementById("claim-form-status");
const claimsSearchInput = document.getElementById("claims-search");
const claimsStatusFilter = document.getElementById("claims-status-filter");
const refreshClaimsBtn = document.getElementById("refresh-claims-btn");
const claimsListStatus = document.getElementById("claims-list-status");
const claimsTableBody = document.getElementById("claims-table-body");

function showElementStatus(element, text, type) {
  element.textContent = text;
  element.className = `status ${type}`;
}

function clearElementStatus(element) {
  element.textContent = "";
  element.className = "status hidden";
}

function formatAmount(amount) {
  const value = Number(amount);
  if (Number.isNaN(value)) {
    return "-";
  }
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDate(isoString) {
  if (!isoString) {
    return "-";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleDateString();
}

function formatStatusLabel(status) {
  return String(status || "submitted").replaceAll("_", " ").toUpperCase();
}

function buildClaimPayload(form) {
  const formData = new FormData(form);
  const optionalText = (key) => {
    const val = String(formData.get(key) || "").trim();
    return val || null;
  };

  return {
    patient_name: String(formData.get("patient_name") || "").trim(),
    patient_id: optionalText("patient_id"),
    policy_number: String(formData.get("policy_number") || "").trim(),
    hospital_name: String(formData.get("hospital_name") || "").trim(),
    admission_date: optionalText("admission_date"),
    discharge_date: optionalText("discharge_date"),
    diagnosis: optionalText("diagnosis"),
    procedure: optionalText("procedure"),
    claimed_amount: Number(formData.get("claimed_amount")),
  };
}

function validateClaimPayload(payload) {
  if (!payload.patient_name) {
    return "Patient name is required.";
  }
  if (!payload.policy_number) {
    return "Policy number is required.";
  }
  if (!payload.hospital_name) {
    return "Hospital name is required.";
  }
  if (!Number.isFinite(payload.claimed_amount) || payload.claimed_amount <= 0) {
    return "Claimed amount must be greater than 0.";
  }
  if (
    payload.admission_date &&
    payload.discharge_date &&
    payload.discharge_date < payload.admission_date
  ) {
    return "Discharge date cannot be earlier than admission date.";
  }
  return null;
}

function renderClaimsTable(claims) {
  claimsTableBody.innerHTML = "";

  if (!claims || claims.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 7;
    cell.className = "empty-cell";
    cell.textContent = "No claims found.";
    row.appendChild(cell);
    claimsTableBody.appendChild(row);
    return;
  }

  for (const claim of claims) {
    const row = document.createElement("tr");

    const cells = [
      claim.claim_reference || "-",
      claim.patient_name || "-",
      claim.policy_number || "-",
      claim.hospital_name || "-",
      formatAmount(claim.claimed_amount),
      formatDate(claim.created_at),
    ];

    cells.forEach((value, idx) => {
      const td = document.createElement("td");
      if (idx === 4) {
        td.className = "num";
      }
      td.textContent = value;
      row.appendChild(td);
    });

    const statusTd = document.createElement("td");
    const badge = document.createElement("span");
    const statusValue = String(claim.status || "submitted").toLowerCase();
    badge.className = `badge badge-${statusValue}`;
    badge.textContent = formatStatusLabel(statusValue);
    statusTd.appendChild(badge);
    row.appendChild(statusTd);

    claimsTableBody.appendChild(row);
  }
}

async function loadClaims() {
  clearElementStatus(claimsListStatus);
  const params = new URLSearchParams();
  const status = claimsStatusFilter.value;
  const search = claimsSearchInput.value.trim();

  if (status && status !== "all") {
    params.set("status", status);
  }
  if (search) {
    params.set("search", search);
  }

  const query = params.toString();
  const url = `${API_BASE}/api/claims${query ? `?${query}` : ""}`;

  try {
    const response = await fetch(url);
    const data = await response.json();

    if (!response.ok || data.status !== "success") {
      showElementStatus(
        claimsListStatus,
        data.message || "Failed to load claims.",
        "error"
      );
      return;
    }

    renderClaimsTable(data.claims);
  } catch (error) {
    showElementStatus(
      claimsListStatus,
      "Could not connect to the ClaimWise backend.",
      "error"
    );
  }
}

async function handleClaimSubmit(event) {
  event.preventDefault();
  const payload = buildClaimPayload(claimForm);
  const validationError = validateClaimPayload(payload);

  if (validationError) {
    showElementStatus(claimFormStatus, validationError, "error");
    return;
  }

  registerClaimBtn.disabled = true;
  showElementStatus(claimFormStatus, "Registering claim...", "loading");

  try {
    const response = await fetch(`${API_BASE}/api/claims`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();

    if (!response.ok || data.status !== "success") {
      const errorMsg =
        data.message ||
        (Array.isArray(data.detail) && data.detail[0]?.msg) ||
        "Failed to register claim.";
      showElementStatus(claimFormStatus, errorMsg, "error");
      return;
    }

    const ref = data.claim?.claim_reference || "";
    showElementStatus(
      claimFormStatus,
      `Claim registered successfully. Reference: ${ref}`,
      "success"
    );
    claimForm.reset();
    await loadClaims();
  } catch (error) {
    showElementStatus(
      claimFormStatus,
      "Could not connect to the ClaimWise backend.",
      "error"
    );
  } finally {
    registerClaimBtn.disabled = false;
  }
}

claimForm.addEventListener("submit", handleClaimSubmit);
claimsStatusFilter.addEventListener("change", loadClaims);
refreshClaimsBtn.addEventListener("click", loadClaims);

let searchTimer = null;
claimsSearchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadClaims, 250);
});

loadClaims();
