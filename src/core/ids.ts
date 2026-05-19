import { v4 as uuidv4 } from 'uuid';

export type IdPrefix = 'evt' | 'del';

export function generateId(prefix: IdPrefix): string {
  return `${prefix}_${uuidv4()}`;
}
