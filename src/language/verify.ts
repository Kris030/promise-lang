import { Expr, init as z3init, Context as Z3Context, } from 'z3-solver';
import { PromiseLangServices } from './promise-lang-module.js';

import * as ast from '../../gen/language/generated/ast.js';

export type Verifiable = Expr;

export interface VerificationService {
    getVerificationPoints(fn: ast.FunctionDefinition): ast.Element[];
    buildZ3Expr(fn: ast.FunctionDefinition, upTo: ast.Element): Verifiable;
}

export class UncachedVerificationService {

    private ctx: Z3Context<'promise-lang'> = null!;

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
        void this.services;

        z3init().then(({ Context, Z3: _ }) => {
            this.ctx = Context('promise-lang');
        });
    }

    public getVerificationPoints(fn: ast.FunctionDefinition): ast.Element[] {
        void fn;

        const solver = new this.ctx.Solver();
        void solver;

        return [];
    }

    public buildZ3Expr(fn: ast.FunctionDefinition, upTo: ast.Element): Verifiable {
        void upTo;
        void fn;
        return null!;
    }

    // private exprToZ3<E extends Arith | Bool>(expr: ast.Expression): Expr | null {

    //     // expr.$cstNode?.text
    //     if (ast.isPrefixUnaryExpr(expr)) {
    //         const inner = this.exprToZ3(expr.expr);

    //         if (!inner)
    //             return null;

    //         switch (expr.op) {
    //             case '!': return this.ctx.Not(inner);
    //             case '+': return inner;
    //             case '-': return inner.neg();
    //             case '~': return;
    //         }
    //     }

    //     return null;
    // }
}

// TODO: z3 as job with timeout
