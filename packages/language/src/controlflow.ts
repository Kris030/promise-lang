import { AstUtils, DocumentSegment, WorkspaceCache } from 'langium';
import { ConstEvaluator, isConstBooleanValue } from './eval.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { expandToNode, joinToNode } from 'langium/generate';
import { VerificationPoint } from './verify.js';
import * as ast from './generated/ast.js';

export type BasicBlockBranch = {
    to: number;
    reachable: boolean | { e: ast.Expression; neg: boolean; };
};

export type BasicBlock = {
    readonly statements: ast.Statement[];
    readonly containerNode: ast.BlockStmt | ast.LoopStmt | ast.WhileLoopStmt | ast.IfStmt | 'entry' | 'exit';
    readonly branches: BasicBlockBranch[];
};

export type ControlFlowGraph = {
    readonly blocks: BasicBlock[];

    readonly entry: number;
    readonly exit: number;
};

export const dumpCfg = (cfg: ControlFlowGraph) => {

    const blocks = cfg.blocks.map((b, i) => {

        const lastStatement = b.statements.length === 0 ? 0 : b.statements.length - 1;

        const branches = [...b.branches.values()].map(br => {
            let label;

            if (br.reachable === true) {
                label = null;
            } else if (br.reachable === false) {
                label = 'unreachable';
            } else {
                label = br.reachable.e.$cstNode?.text ?? '';

                if (br.reachable.neg) {
                    label = `!(${label})`;
                }
            }

            label = label ? ` [label="${escapeGraphvizString(label)}"]` : undefined;

            return expandToNode`s${i}${i === cfg.entry ? 0 : lastStatement} -> s${br.to}0${label};`;
        });

        if (i === cfg.entry) {
            return expandToNode`
                subgraph cluster_b${i} {
                    label="entry";
                    s${i}0 [label="entry"];
                }
                ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}
            `;
        }

        if (i === cfg.exit) {
            return expandToNode`
                subgraph cluster_b${i} {
                    label="exit";
                    s${i}0 [label="exit"];
                }
                ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}
            `;
        }

        const stmts = b.statements.length === 0
            ? [expandToNode`s${i}0 [label=""];`]
            : b.statements.map((s, j) => expandToNode`
            s${i}${j} [label="${escapeGraphvizString(s.$cstNode?.text ?? '')}"];
            ${j === b.statements.length - 1 ? undefined : `s${i}${j} -> s${i}${j + 1};`}
        `);

        const node = expandToNode`
            subgraph cluster_b${i} {
                label="b${i}";

                ${joinToNode(stmts, { appendNewLineIfNotEmpty: true })}
            }
        `;

        return expandToNode`
            ${node}
            ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}

        `;
    });

    return expandToNode`
        digraph CFG {
            ${joinToNode(blocks, { appendNewLineIfNotEmpty: true })}
        }
    `;
};

function escapeGraphvizString(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r?\n/g, '\\n');
}

export interface ControlFlowService {
    build(stmts: ast.BlockStmt, upTo?: VerificationPoint): ControlFlowGraph;
    getNonReturningPaths(cfg: ControlFlowGraph): (BasicBlock & {
        containerNode: Exclude<BasicBlock['containerNode'], 'exit'>;
    })[];
}

export class UncachedControlFlowService implements ControlFlowService {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    public build(stmts: ast.BlockStmt, upTo?: VerificationPoint): ControlFlowGraph {
        return new ControlFlowGraphBuildHelper(this.services, stmts).build(upTo);
    }

    public getNonReturningPaths(cfg: ControlFlowGraph) {
        const visited = new Set<number>();
        const stack: number[] = [cfg.entry];

        const res: ReturnType<ControlFlowService['getNonReturningPaths']> = [];

        while (stack.length > 0) {
            const blockIndex = stack.pop()!;

            if (visited.has(blockIndex))
                continue;

            visited.add(blockIndex);

            const block = cfg.blocks[blockIndex];

            // doesn't count
            if (block.containerNode === 'exit' || block.statements.find(ast.isReturnStmt))
                continue;

            // branch has the exit block as it's only successor, so it doesn't return
            const branches = [...block.branches];

            const withoutExits = branches.filter(b =>
                !(b.to === cfg.exit && computeReachable(b.reachable, this.services.ConstEvaluator))
            );
            if (withoutExits.length !== branches.length) {
                const hasReachableBranches = withoutExits.some(b => b.reachable === true);
                if (!hasReachableBranches) {
                    res.push(block as typeof res[number]);
                    continue;
                }
            }

            for (const branch of branches) {
                if (computeReachable(branch.reachable, this.services.ConstEvaluator))
                    stack.push(branch.to);
            }

        }

        return res;
    }
}

class ControlFlowGraphBuildHelper {

    private readonly stmts: ast.BlockStmt;
    private range?: DocumentSegment['range'];
    readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices, stmts: ast.BlockStmt) {
        this.services = services;
        this.stmts = stmts;
    }

    build(upTo?: VerificationPoint): ControlFlowGraph {
        if (upTo) {
            if (!(this.stmts.$cstNode && upTo.point.node.$cstNode)) {
                throw new Error('no cst...?');
            }

            this.range = {
                start: this.stmts.$cstNode.range.start,
                end: upTo.point.node.$cstNode.range.end,
            };
        }

        this.exit = this.insertNewBlock('exit');
        const body = this.insertBlock(this.stmts, this.exit);
        this.entry = this.insertNewBlockBefore('entry', body, true);

        return {
            blocks: this.blocks,
            entry: this.entry,
            exit: this.exit,
        };
    }

    readonly blocks: BasicBlock[] = [];

    entry: number = -1;
    exit: number = -1;

    readonly loops: Map<ast.WhileLoopStmt | ast.LoopStmt, { exit: number; header: number; }> = new Map();

    insertNewBlock(containerNode: BasicBlock['containerNode']): number {
        return this.blocks.push({
            statements: [],
            containerNode,
            branches: [],
        }) - 1;
    }

    insertNewBlockBefore(containerNode: BasicBlock['containerNode'], before: number, reachable: BasicBlockBranch['reachable']): number {
        const b = this.insertNewBlock(containerNode);
        this.insertEdge(b, before, reachable);
        return b;
    }

    insertEdge(from: number, to: number, reachable: BasicBlockBranch['reachable']) {
        this.blocks[from].branches.push({ to, reachable });
    }

    insertStmtToBlock(stmt: ast.Statement, block: number) {
        try {
            this.blocks[block].statements.unshift(stmt);
        } catch (e) {
            throw e;
        }
    }

    private insertBlock(block: ast.BlockStmt, succ: number): number {
        if (block.stmts.length === 0) {
            return this.insertNewBlockBefore(block, succ, true);
        }

        let insertNewBlock = true;

        // reverse
        for (let i = 0; i < block.stmts.length; i++) {
            const s = block.stmts[block.stmts.length - 1 - i];

            if (!ast.isStatement(s))
                continue;

            if (!this.isInRange(s))
                continue;

            if (insertNewBlock && !this.isTerminator(s)) {
                succ = this.insertNewBlockBefore(block, succ, true);
            }

            insertNewBlock = this.isTerminator(s);
            succ = this.insertStmt(s, succ);
        }

        return succ;
    }

    private isTerminator(stmt: ast.Statement): stmt is ast.WhileLoopStmt | ast.LoopStmt | ast.ReturnStmt | ast.IfStmt {
        return ast.isWhileLoopStmt(stmt) ||
            ast.isLoopStmt(stmt) ||
            ast.isReturnStmt(stmt) ||
            ast.isIfStmt(stmt);
    }

    private insertStmt(stmt: ast.Statement, block: number): number {
        if (ast.isIfStmt(stmt))
            return this.insertIfStmt(stmt, block);

        if (ast.isWhileLoopStmt(stmt))
            return this.insertWhileStmt(stmt, block);

        if (ast.isLoopStmt(stmt))
            return this.insertLoopStmt(stmt, block);

        if (ast.isBlockStmt(stmt))
            return this.insertBlock(stmt, block);

        if (ast.isExpressionStmt(stmt)) {
            this.insertStmtToBlock(stmt, block);
            return block;
            // return this.insertExpression(stmt.expr, block);
        }

        if (ast.isAssignmentStmt(stmt))
            return this.insertAssignmentStmt(stmt, block);

        if (ast.isVariableDeclaration(stmt))
            return this.insertVariableDeclaration(stmt, block);

        if (ast.isExpressionStmt(stmt) ||
            ast.isAssignmentStmt(stmt) ||
            ast.isVariableDeclaration(stmt)) {
            this.insertStmtToBlock(stmt, block);
            return block;
        }

        if (ast.isReturnStmt(stmt))
            return this.insertReturnStmt(stmt, block);

        if (ast.isBreakStmt(stmt))
            return this.insertBreakStmt(stmt, block);

        if (ast.isContinueStmt(stmt))
            return this.insertContinueStmt(stmt, block);

        throw new Error('unknown type of statement...?');
    }

    private insertBreakStmt(stmt: ast.BreakStmt, block: number) {
        // return to the labeled or to the nearest loop
        this.insertStmtToBlock(stmt, block);

        const loop = stmt.label?.ref?.$container ??
            AstUtils.getContainerOfType(stmt, n => ast.isWhileLoopStmt(n) || ast.isLoopStmt(n))!;

        const loopExit = this.loops.get(loop)!.exit;

        if (!this.blocks[block].branches.find(b => b.reachable === true && b.to === loopExit))
            this.insertEdge(block, loopExit, true)

        return block;
    }

    private insertContinueStmt(stmt: ast.ContinueStmt, block: number) {
        // return to the labeled or to the nearest loop
        this.insertStmtToBlock(stmt, block);

        const loop = stmt.label?.ref?.$container ??
            AstUtils.getContainerOfType(stmt, n => ast.isWhileLoopStmt(n) || ast.isLoopStmt(n))!;

        const loopHead = this.loops.get(loop)!.header;

        if (!this.blocks[block].branches.find(b => b.reachable === true && b.to === loopHead))
            this.insertEdge(block, loopHead, true)

        return block;
    }

    private insertAssignmentStmt(stmt: ast.AssignmentStmt, block: number): number {
        this.insertStmtToBlock(stmt, block);

        // this.insertExpression(stmt.val, block);
        // this.insertExpression(stmt.left, block);

        return block;
    }

    private insertVariableDeclaration(stmt: ast.VariableDeclaration, block: number): number {
        this.insertStmtToBlock(stmt, block);
        // this.insertExpression(stmt.initial, block);
        return block;
    }

    private insertReturnStmt(stmt: ast.ReturnStmt, block: number): number {
        block = this.insertNewBlockBefore(stmt.$container! as ast.BlockStmt, this.exit, true);

        this.insertStmtToBlock(stmt, block);

        return block;
    }

    private insertLoopStmt(stmt: ast.LoopStmt, exit: number): number {
        const header = this.insertNewBlock(stmt);
        this.loops.set(stmt, { header, exit, });

        const body = this.insertBlock(stmt.block, header);

        if (body !== header)
            this.insertEdge(header, body, true);

        return header;
    }

    private insertIfStmt(stmt: ast.IfStmt, block: number): number {
        let falseBlock = block;
        if (stmt.else) {
            if (ast.isBlockStmt(stmt.else)) {
                falseBlock = this.insertBlock(stmt.else, block);
            } else {
                falseBlock = this.insertIfStmt(stmt.else, block);
            }
        }

        const trueBlock = this.insertBlock(stmt.block, block);
        const entry = this.insertNewBlock(stmt);

        this.insertEdge(entry, trueBlock, { e: stmt.condition, neg: false });
        this.insertEdge(entry, falseBlock, { e: stmt.condition, neg: true });

        // this.insertStmtToBlock(stmt, entry);

        // return this.insertExpression(stmt.condition, entry);
        return entry;
    }

    private insertWhileStmt(stmt: ast.WhileLoopStmt, exit: number): number {
        const header = this.insertNewBlock(stmt);
        this.loops.set(stmt, { header, exit, });

        const body = this.insertBlock(stmt.block, header);

        this.insertEdge(header, body, { e: stmt.condition, neg: false, });
        this.insertEdge(header, exit, { e: stmt.condition, neg: true, });

        // this.insertStmtToBlock(stmt, header);
        // this.insertExpression(stmt.condition, header);

        return header;
    }

    private isInRange(stmt: ast.Statement): boolean {
        if (!this.range || !stmt.$cstNode)
            return true;

        const stmtRange = stmt.$cstNode.range;
        const endsBefore = stmtRange.end.line < this.range.start.line ||
            (stmtRange.end.line === this.range.start.line && stmtRange.end.character < this.range.start.character);
        const startsAfter = stmtRange.start.line > this.range.end.line ||
            (stmtRange.start.line === this.range.end.line && stmtRange.start.character > this.range.end.character);

        return !endsBefore && !startsAfter;
    }

    // private insertExpression(expr: ast.Expression, block: number): number {
    //     this.insertStmtToBlock(expr, block);

    // no need to elaborate expressions, verification will recurse either way
    // return block;

    // if (ast.isPostfixExpr(expr)) {
    //     this.insertExpression(expr.left, block);

    //     if (ast.isCallExprSuffix(expr.suffix)) {
    //         for (let i = expr.suffix.args.length - 1; i >= 0; i--) {
    //             this.insertExpression(expr.suffix.args[i], block);
    //         }

    //         return block;
    //     }

    //     if (ast.isIndexExprSuffix(expr.suffix)) {
    //         this.insertExpression(expr.suffix.idx, block);
    //         return block;
    //     }
    // }

    // if (ast.isArraySizeExpression(expr) && ast.isExpression(expr.memberRef)) {
    //     return this.insertExpression(expr.memberRef, block);
    // }

    // if (ast.isCreateArrayExpr(expr)) {
    //     return this.insertExpression(expr.default, block);
    // }

    // if (ast.isPromiseCheckExpr(expr)) {
    //     for (let i = expr.promises.length - 1; i >= 0; i--) {
    //         const a = expr.promises[i].attachment;

    //         if (ast.isAnonymPromiseAttachment(a)) {
    //             this.insertExpression(a.expr, block);
    //         } else {
    //             if (a.promise.ref) {
    //                 this.insertExpression(a.promise.ref.expr, block);
    //             } else {
    //                 throw new Error('promise ref not solved');
    //             }
    //         }
    //     }

    //     return block;
    // }

    // if (ast.isCastExpression(expr)) {
    //     return this.insertExpression(expr.expr, block);
    // }

    // if (ast.isStructLiteral(expr)) {
    //     for (let i = expr.members.length - 1; i >= 0; i--) {
    //         this.insertExpression(expr.members[i].value, block);
    //     }

    //     return block;
    // }

    // if (ast.isArrayLiteral(expr)) {
    //     if (expr.repeat) {
    //         const repeats = expr.elements.length - expr.elements.length;

    //         for (let i = repeats; i >= 0; i--) {
    //             this.insertExpression(expr.elements[expr.elements.length - 1], block);
    //         }
    //     }

    //     for (let i = expr.elements.length - 1; i >= 0; i--) {
    //         this.insertExpression(expr.elements[i], block);
    //     }

    //     return block;
    // }

    // if (ast.isBinaryExpr(expr))
    //     return this.insertExpression(expr.right, block), this.insertExpression(expr.left, block);

    // if (ast.isPrefixUnaryExpr(expr))
    //     return this.insertExpression(expr.expr, block);

    // return block;
    // }
}

export class CachedControlFlowService implements ControlFlowService {

    private readonly uncached: UncachedControlFlowService;

    private readonly cache: WorkspaceCache<ast.BlockStmt, Map<VerificationPoint | null, ControlFlowGraph>>;
    private readonly nrpCache: WorkspaceCache<ControlFlowGraph, ReturnType<ControlFlowService['getNonReturningPaths']>>;

    constructor(services: PromiseLangServices) {
        this.uncached = new UncachedControlFlowService(services);
        this.nrpCache = new WorkspaceCache(services.shared);
        this.cache = new WorkspaceCache(services.shared);
    }

    build(stmts: ast.BlockStmt, upTo?: VerificationPoint) {
        const u = upTo ?? null;

        const map = this.cache.get(stmts, () => new Map());

        const cfg = map.get(u);
        if (cfg)
            return cfg;

        const cfgn = this.uncached.build(stmts, upTo);
        map.set(u, cfgn);
        return cfgn;
    }

    getNonReturningPaths(cfg: ControlFlowGraph) {
        return this.nrpCache.get(cfg, () => this.uncached.getNonReturningPaths(cfg));
    }
}

export function computeReachable(reachable: BasicBlockBranch['reachable'], ConstEvaluator: ConstEvaluator): boolean {
    if (typeof reachable === 'boolean')
        return reachable;

    const val = ConstEvaluator.evaluateConstExpr(reachable.e);

    // if we can't determine the value, we assume it's reachable
    if (val === null)
        return true;

    if (!isConstBooleanValue(val))
        throw new Error('branch condition is not a constant boolean value');

    // XOR
    return reachable.neg !== val.val;
}
