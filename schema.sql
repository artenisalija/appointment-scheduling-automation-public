CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  service_type text NOT NULL,
  datetime timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')),
  reminder_24h_sent boolean NOT NULL DEFAULT false,
  reminder_2h_sent boolean NOT NULL DEFAULT false,
  review_sent boolean NOT NULL DEFAULT false,
  followup_count integer NOT NULL DEFAULT 0 CHECK (followup_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS appointments_datetime_idx ON appointments (datetime);
CREATE INDEX IF NOT EXISTS appointments_status_datetime_idx ON appointments (status, datetime);
CREATE INDEX IF NOT EXISTS appointments_reminder_24h_idx ON appointments (datetime)
  WHERE reminder_24h_sent = false AND status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS appointments_reminder_2h_idx ON appointments (datetime)
  WHERE reminder_2h_sent = false AND status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS appointments_review_idx ON appointments (datetime)
  WHERE review_sent = false AND status = 'completed';

-- Required by the cancellation/waitlist branch in the workflow.
CREATE TABLE IF NOT EXISTS waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  service_type text NOT NULL,
  preferred_datetime timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'claimed', 'expired', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS waitlist_slot_idx ON waitlist (service_type, preferred_datetime, created_at)
  WHERE status = 'waiting';
