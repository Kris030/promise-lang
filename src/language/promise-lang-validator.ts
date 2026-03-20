import { PromiseLangAstType } from '../../gen/language/generated/ast.js';
import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: PromiseLangServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.PromiseLangValidator;
    const checks: ValidationChecks<PromiseLangAstType> = {
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class PromiseLangValidator {

    validateSmth(this: void, ty: void, accept: ValidationAcceptor): void {
        void ty; void accept;
    }
} 
