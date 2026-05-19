export interface EventRow {
  id: string;
  type: string;
  payload: string;             // raw JSON string in DB
  idempotency_key: string | null;
  received_at: string;
}

export interface Event {
  id: string;
  type: string;
  payload: unknown;            // parsed
  idempotency_key: string | null;
  received_at: string;
}

export interface EventInput {
  type: string;
  payload: unknown;
}
