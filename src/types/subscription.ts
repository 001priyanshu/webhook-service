export interface SubscriptionRow {
  id: number;
  target_url: string;
  secret: string | null;
  event_types: string;       // raw JSON in DB
  active: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface Subscription {
  id: number;
  target_url: string;
  secret: string | null;
  event_types: string[];     // parsed
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionInput {
  target_url: string;
  secret?: string | null;
  event_types: string[];
  active?: boolean;
}

export interface SubscriptionUpdate {
  target_url?: string;
  secret?: string | null;
  event_types?: string[];
  active?: boolean;
}
