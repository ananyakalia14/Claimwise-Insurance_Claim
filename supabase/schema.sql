-- ClaimWise Phase 1: Initial Supabase PostgreSQL Schema
-- Run this script in the Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Policies
CREATE TABLE IF NOT EXISTS policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_number TEXT NOT NULL UNIQUE,
    insurer TEXT NOT NULL,
    product_name TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    sum_insured NUMERIC(12, 2) NOT NULL CHECK (sum_insured >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT policies_valid_dates CHECK (end_date >= start_date)
);

-- 2. Claims
CREATE TABLE IF NOT EXISTS claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_reference TEXT NOT NULL UNIQUE,
    patient_name TEXT NOT NULL,
    patient_id TEXT,
    policy_id UUID REFERENCES policies(id) ON DELETE SET NULL,
    hospital_name TEXT NOT NULL,
    admission_date DATE,
    discharge_date DATE,
    diagnosis TEXT,
    procedure TEXT,
    claimed_amount NUMERIC(12, 2) NOT NULL CHECK (claimed_amount >= 0),
    status TEXT NOT NULL DEFAULT 'submitted' CHECK (
        status IN (
            'submitted',
            'under_review',
            'assessed',
            'approved',
            'rejected',
            'info_requested'
        )
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT claims_valid_dates CHECK (
        discharge_date IS NULL
        OR admission_date IS NULL
        OR discharge_date >= admission_date
    )
);

-- 3. Claim Documents
CREATE TABLE IF NOT EXISTS claim_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
    document_name TEXT NOT NULL,
    document_type TEXT NOT NULL CHECK (
        document_type IN (
            'hospital_bill',
            'discharge_summary',
            'prescription',
            'investigation_report',
            'payment_receipt',
            'other'
        )
    ),
    storage_path TEXT NOT NULL UNIQUE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Claim Assessments
CREATE TABLE IF NOT EXISTS claim_assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
    ai_response JSONB NOT NULL DEFAULT '{}'::jsonb,
    financial_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    readiness_score NUMERIC(5, 2) CHECK (
        readiness_score IS NULL
        OR (readiness_score >= 0 AND readiness_score <= 100)
    ),
    recommendation TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Claim Reviews
CREATE TABLE IF NOT EXISTS claim_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
    reviewer_name TEXT NOT NULL,
    final_decision TEXT NOT NULL CHECK (
        final_decision IN ('approved', 'rejected', 'partial', 'info_requested')
    ),
    comments TEXT,
    decision_date TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Claim Activity
CREATE TABLE IF NOT EXISTS claim_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
    activity_type TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Helpful indexes for common lookups
CREATE INDEX IF NOT EXISTS idx_claims_policy_id ON claims(policy_id);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims(status);
CREATE INDEX IF NOT EXISTS idx_claim_documents_claim_id ON claim_documents(claim_id);
CREATE INDEX IF NOT EXISTS idx_claim_assessments_claim_id ON claim_assessments(claim_id);
CREATE INDEX IF NOT EXISTS idx_claim_reviews_claim_id ON claim_reviews(claim_id);
CREATE INDEX IF NOT EXISTS idx_claim_activity_claim_id ON claim_activity(claim_id);

-- 7. Users (Application Login & Roles)
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee' CHECK (
        role IN ('admin', 'employee', 'reviewer')
    ),
    employment_type TEXT NOT NULL DEFAULT 'permanent' CHECK (
        employment_type IN ('permanent', 'intern')
    ),
    department TEXT,
    expires_at TIMESTAMPTZ,
    approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (
        approval_status IN ('pending', 'approved', 'rejected')
    ),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- 8. Claim Communications (Resend Email Log)
CREATE TABLE IF NOT EXISTS claim_communications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID REFERENCES claims(id) ON DELETE SET NULL,
    channel TEXT NOT NULL DEFAULT 'email',
    direction TEXT NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound', 'inbound')),
    sender_email TEXT,
    recipient_email TEXT,
    subject TEXT,
    message_text TEXT,
    provider TEXT NOT NULL DEFAULT 'resend',
    provider_message_id TEXT,
    delivery_status TEXT NOT NULL DEFAULT 'sent',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_claim_communications_claim_id ON claim_communications(claim_id);

-- Enable Row Level Security (no unrestricted public policies)
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_communications ENABLE ROW LEVEL SECURITY;
