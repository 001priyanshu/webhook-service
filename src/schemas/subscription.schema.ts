import Joi from 'joi';

// Filter string: one segment plus optional ".*" wildcard, or pure "*".
// Examples: "*", "order.created", "user.*"
const filterPattern = /^(\*|[a-z0-9_]+(\.\*|\.[a-z0-9_]+)*)$/i;

export const createSubscriptionSchema = Joi.object({
  target_url: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
  secret: Joi.string().min(8).max(256).allow(null, '').optional(),
  event_types: Joi.array().items(Joi.string().pattern(filterPattern)).min(1).required(),
  active: Joi.boolean().optional(),
});

export const updateSubscriptionSchema = Joi.object({
  target_url: Joi.string().uri({ scheme: ['http', 'https'] }).optional(),
  secret: Joi.string().min(8).max(256).allow(null, '').optional(),
  event_types: Joi.array().items(Joi.string().pattern(filterPattern)).min(1).optional(),
  active: Joi.boolean().optional(),
}).min(1);
