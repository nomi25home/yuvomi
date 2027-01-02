import { idParam, op, withCaseReasons, withValidationRefusal } from '../helpers.js';

export function operatorsPaths() {
  return withCaseReasons('operators', CASE_REASONS, {
    '/api/v1/operators': {
      get: op({
        summary: 'List operator accounts',
        tag: 'Operators',
        description: 'Admin only. An operator is a `users` row of its own kind (#2086, DECISIONS entry 4): it can administer the household, but it is never one of its members - the same exclusion as the display account, through the one member predicate. `system_admin` says whether it currently holds the admin flag; `last_signed_in_at` is null until it has signed in once.',
      }),
      post: withValidationRefusal(op({
        summary: 'Create an operator account',
        tag: 'Operators',
        stateChanging: true,
        requestBody: {
          required: true,
          description: 'JSON request body',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'display_name', 'password'],
                properties: {
                  username: {
                    type: 'string', minLength: 3, maxLength: 64,
                    description: 'Letters, digits, dots, hyphens and underscores only.',
                  },
                  display_name: { type: 'string', minLength: 1, maxLength: 128 },
                  password: { type: 'string', minLength: 8 },
                  system_admin: {
                    type: 'boolean',
                    description: 'Whether the new operator holds the admin flag and can reach Settings. Defaults to false.',
                  },
                },
              },
            },
          },
        },
        description: 'Admin only. Creates a new `users` row marked as an operator, signing in with username and password like any member - an existing account can never be turned into one, the same rule as the display account. The account never owns or is assigned household content: it is excluded from every list of people through the member predicate, whether or not it holds the admin flag.',
      })),
    },
    '/api/v1/operators/{id}': {
      patch: withValidationRefusal(op({
        summary: 'Give or take an operator’s admin flag',
        tag: 'Operators',
        stateChanging: true,
        params: [idParam('id', 'Operator ID')],
        requestBody: {
          required: true,
          description: 'JSON request body',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['system_admin'],
                properties: { system_admin: { type: 'boolean' } },
              },
            },
          },
        },
        description: 'Admin only.',
      })),
      delete: withValidationRefusal(op({
        summary: 'Delete an operator account',
        tag: 'Operators',
        stateChanging: true,
        params: [idParam('id', 'Operator ID')],
        description: 'Admin only. Removes the account; it was never a household member, so nothing else points at it.',
      })),
    },
  });
}

const OPERATOR_GONE = '`operators_operator_not_found` (404, there is no operator with this id, or it has been deleted)';

// #2267: der Grund, den die Route neben `error` sendet.
const CASE_REASONS = {
  '/api/v1/operators': { post: '`operators_username_invalid` (400, the username does not match the allowed pattern)' },
  '/api/v1/operators/{id}': {
    patch: OPERATOR_GONE,
    delete: OPERATOR_GONE,
  },
};
