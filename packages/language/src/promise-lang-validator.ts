import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { PromiseLangAstType, Person } from './generated/ast.js';
import type { PromiseLangServices } from './promise-lang-module.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: PromiseLangServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.PromiseLangValidator;
    const checks: ValidationChecks<PromiseLangAstType> = {
        Person: validator.checkPersonStartsWithCapital
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class PromiseLangValidator {

    checkPersonStartsWithCapital(person: Person, accept: ValidationAcceptor): void {
        if (person.name) {
            const firstChar = person.name.substring(0, 1);
            if (firstChar.toUpperCase() !== firstChar) {
                accept('warning', 'Person name should start with a capital.', { node: person, property: 'name' });
            }
        }
    }

}
