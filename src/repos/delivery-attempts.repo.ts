import { BaseRepo } from './base.repo';
import type { Db } from '../db/connection';
import type { DeliveryAttempt, AttemptResult } from '../types/delivery-attempt';

export class DeliveryAttemptsRepo extends BaseRepo<DeliveryAttempt> {
  constructor(db: Db) {
    super(db, 'delivery_attempts', 'id');
  }

  async record(deliveryId: string, attemptNo: number, result: AttemptResult): Promise<DeliveryAttempt> {
    return this.insert({
      delivery_id: deliveryId,
      attempt_no: attemptNo,
      http_status: result.http_status,
      response_body: result.response_body,
      error: result.error,
      duration_ms: result.duration_ms,
    });
  }

  async listByDelivery(deliveryId: string): Promise<DeliveryAttempt[]> {
    return this.findMany(
      { delivery_id: deliveryId },
      { orderBy: 'attempted_at', orderDir: 'DESC' },
    );
  }
}
