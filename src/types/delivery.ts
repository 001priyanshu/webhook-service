export type DeliveryStatus = 'pending' | 'in_flight' | 'delivered' | 'failed';

export interface Delivery {
  id: string;
  event_id: string;
  subscription_id: number;
  status: DeliveryStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  leased_until: string | null;
  created_at: string;
  updated_at: string;
}
