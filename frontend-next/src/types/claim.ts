export type ClaimStatus =
  | "submitted"
  | "under_review"
  | "assessed"
  | "approved"
  | "rejected"
  | "info_requested";

export interface ClaimRecord {
  id: string;
  claim_reference: string;
  patient_name: string;
  patient_id: string | null;
  policy_id: string | null;
  policy_number: string | null;
  hospital_name: string;
  admission_date: string | null;
  discharge_date: string | null;
  diagnosis: string | null;
  procedure: string | null;
  claimed_amount: number;
  status: ClaimStatus | string;
  created_at: string;
  insurer?: string | null;
  product_name?: string | null;
  sum_insured?: number | null;
}

export interface ClaimCreatePayload {
  patient_name: string;
  patient_id: string | null;
  policy_number: string;
  hospital_name: string;
  admission_date: string | null;
  discharge_date: string | null;
  diagnosis: string | null;
  procedure: string | null;
  claimed_amount: number;
}
