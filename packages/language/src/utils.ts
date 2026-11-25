import { BuiltinFloatTypeNames, BuiltinIntegerTypeNames, BuiltinNumericTypeNames, BuiltinSignedIntegerTypeNames } from './builtins.js';
import { GeneratedPromiseAttachment, type VerificationPoint } from './verify.js';
import * as ast from './generated/ast.js';

// @ts-ignore
import { TextEncoder } from 'node:util';

export const toFQN = (el: ast.StructDeclaration | ast.FunctionDefinition): `${string}::${string}` =>
    `${el.$document?.uri}::${el.name}`;

export const parseIntLit = (il: ast.IntLiteral): {
    intType: BuiltinIntegerTypeNames;
    num: bigint;
} => {
    // has to succeed, otherwise it couldn't have been parsed as an int literal
    const [_, neg, num, type] = ast.PromiseLangTerminals.IntLiteralTerm.exec(il.val)! as (string | undefined)[];

    if (!num)
        throw Error('int lit unmatched??');

    const n = BigInt(num);

    return {
        intType: (type as BuiltinIntegerTypeNames | undefined) ?? 'i32',
        num: neg !== undefined ? -n : n,
    };
};

export const parseFloatLit = (fl: ast.FloatLiteral): {
    type: BuiltinFloatTypeNames;
    whole: number;
    frac: number;
    neg: boolean;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [, neg1, whole1, frac, type1, neg2, whole2, type2] = ast.PromiseLangTerminals.FloatLiteralTerm.exec(fl.val)! as (string | undefined)[];

    const whole = whole1 ?? whole2;
    const neg = neg1 !== undefined || neg2 !== undefined;

    return {
        type: ((type1 ?? type2) as BuiltinFloatTypeNames | undefined) ?? 'f32',
        whole: Number(whole),
        frac: Number(frac ?? 0),
        neg,
    };
};

const unescapeChar = (c: string) => {
    switch (c) {
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        case '0': return '\0';

        default: return c;
    }
};

export const parseStrLit = (sl: ast.StringLiteral): {
    modifiers: string;
    binary: Uint32Array<ArrayBuffer>;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, modifier, value] = ast.PromiseLangTerminals.StringLiteralTerm.exec(sl.val)! as (string | undefined)[];

    if (typeof value !== 'string')
        throw Error('str lit unmatched??');

    let str = '';
    for (let i = 0; i < value.length; i++) {
        const c = value[i];
        str += c === '\\' ? unescapeChar(value[++i]!) : c;
    }

    return {
        binary: new Uint32Array(new TextEncoder().encode(str)),
        modifiers: modifier ?? '',
    };
};

export const parseCharLit = (cl: ast.CharLiteral): {
    binary: Uint32Array<ArrayBuffer>;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, value] = ast.PromiseLangTerminals.CharLiteralTerm.exec(cl.val)!;

    if (!value)
        throw Error('char lit unmatched??');

    const c = value[0] === '\\' ? unescapeChar(value[1]!) : value[0];

    return {
        binary: new Uint32Array(new TextEncoder().encode(c)),
    };
};

// TODO: size sizes
export const getSizeTypeBits = (): 8 | 16 | 32 | 64 | 128 => 64;

export const getIntTypeBits = (t: BuiltinIntegerTypeNames): 8 | 16 | 32 | 64 | 128 => {
    switch (t) {
        case 'u8': case 'i8': return 8;
        case 'u16': case 'i16': return 16;
        case 'u32': case 'i32': return 32;
        case 'u64': case 'i64': return 64;
        case 'u128': case 'i128': return 128;

        case 'usize': case 'isize': return getSizeTypeBits();
    }
};

export const getIntTypeRange = (t: BuiltinIntegerTypeNames): [bigint, bigint] => {
    const b = getIntTypeBits(t);

    if (isSignedIntegerTypeName(t)) {
        const m = 1n << BigInt(b - 1);
        return [-m, m - 1n];
    } else {
        return [0n, (1n << BigInt(b)) - 1n];
    }
};

export type FloatRoundingMode =
    'RNE' |
    'RNA' |
    'RTP' |
    'RTN' |
    'RTZ';

// TODO: fp rounding modes...?
export const getFloatRoundingMode = (): FloatRoundingMode => 'RNE';

export type StripStringPrefixT<Pre extends string, Str extends string> =
    Str extends `${Pre}${infer R}` ? R : never;

export type ParseIntT<T> = T extends `${infer N extends number}` ? N : never

export const getVerificationPointPreLabeler = (v: VerificationPoint, escaped: boolean): string => {
    const lt = escaped ? '&lt;' : '<';
    const gt = escaped ? '&gt;' : '>';

    const ps = v.promises.map(promiseToString).join(' ');

    return `${lt}${ps}${gt}`;
};

export const getVerificationPointPostLabeler = (v: VerificationPoint, escaped: boolean): string => {
    const lt = escaped ? '&lt;' : '<';
    const gt = escaped ? '&gt;' : '>';

    return `${lt}/${gt}`;
};

export const promiseToString = (p: ast.PromiseAttachment | GeneratedPromiseAttachment): string => {
    if ('$type' in p)
        return p.$cstNode?.text ?? '[NO TEXT]';

    const k = p.kind;

    switch (k) {
        case 'index-in-range': return `{ $ < ${(p.size ? `${p.size}usize` : `array_size(${p.array.$cstNode?.text})`)} }`;

        case 'div-by-zero': return `{ $ != ${zero(p.type)} }`;

        // TODO: better?
        case 'cast-in-range': return `{ ${p.range[0]} <= $ && $ <= ${p.range[1]} }`;

        case 'no-overflow':
            const [min, max] = getIntTypeRange(p.type);
            return `{ ${min} <= $ && $ <= ${max} }`;

        case 'assert': return `{ $ }`;

        case 'assign-promise-on-parent': return promiseToString(p.original);

        default:
            const _exhaust: never = k;
            return _exhaust;
    }
};

export const zero = <T extends BuiltinNumericTypeNames>(numT: T): `0${T}` => `0${numT}`;

export const isSignedIntegerTypeName = (n: BuiltinIntegerTypeNames): n is BuiltinSignedIntegerTypeNames => {
    switch (n) {
        case 'u8':
        case 'u16':
        case 'u32':
        case 'u64':
        case 'u128':
        case 'usize':
            return false;

        case 'i8':
        case 'i16':
        case 'i32':
        case 'i64':
        case 'i128':
        case 'isize':
            return true;

        default:
            const _exhaust: never = n;
            return _exhaust;
    }
};

export const clamp = <T extends number | bigint>(v: T, min: T, max: T) => {
    if (v <= min)
        return min;

    if (v >= max)
        return max;

    return v;
};

export const multSat = (t: BuiltinIntegerTypeNames, a: bigint, b: bigint) => clamp(a * b, ...getIntTypeRange(t));
export const addSat = (t: BuiltinIntegerTypeNames, a: bigint, b: bigint) => clamp(a + b, ...getIntTypeRange(t));
export const subSat = (t: BuiltinIntegerTypeNames, a: bigint, b: bigint) => clamp(a - b, ...getIntTypeRange(t));
