export interface DeliveryAttempt {
  id: number;
  delivery_id: string;
  attempt_no: number;
  http_status: number | null;
  response_body: string | null;
  error: string | null;
  duration_ms: number;
  attempted_at: string;
}

export interface AttemptResult {
  http_status: number | null;
  response_body: string | null;
  error: string | null;
  duration_ms: number;
}
