/*
 * Shared types for App Service Definitions.
 *
 * Dependency direction is fixed: core ← service definitions/providers ← UI.
 * Definition modules contain types and token names only; no runtime imports
 * of managers, rootScope or UI code.
 */

export type MaybePromise<T> = T | Promise<T>;
