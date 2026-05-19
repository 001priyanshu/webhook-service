import Joi from 'joi';

const eventTypePattern = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/i;

export const ingestEventSchema = Joi.object({
  type: Joi.string().pattern(eventTypePattern).max(128).required(),
  payload: Joi.any().required(),
});
