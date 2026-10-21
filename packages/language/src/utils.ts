import { BuiltinFloatTypeNames, BuiltinIntegerTypeNames, BuiltinNumericTypeNames } from './builtins.js';
import { type VerificationPoint } from './verify.js';
import * as ast from './generated/ast.js';

// @ts-ignore
import { TextEncoder } from 'node:util';

export const toFQN = (el: ast.StructDeclaration | ast.FunctionDefinition): `${string}::${string}` =>
    `${el.$document?.uri}::${el.name}`;

export const parseIntLit = (il: ast.IntLiteral): {
    intType: BuiltinIntegerTypeNames;
    num: number;
} => {
    // has to succeed, otherwise it couldn't have been parsed as an int literal
    const [_, num, type] = ast.PromiseLangTerminals.IntLiteralTerm.exec(il.val)!;

    if (!num)
        throw Error('int lit unmatched??');

    return {
        intType: (type as BuiltinIntegerTypeNames | undefined) ?? 'i32',
        num: Number(num),
    };
};

export const parseFloatLit = (fl: ast.FloatLiteral): {
    type: BuiltinFloatTypeNames;
    whole: number;
    frac: number;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, whole1, frac, type1, whole2, type2] = ast.PromiseLangTerminals.FloatLiteralTerm.exec(fl.val)!;

    const whole = whole1 ?? whole2;

    return {
        type: ((type1 ?? type2) as BuiltinFloatTypeNames | undefined) ?? 'f32',
        whole: Number(whole),
        frac: Number(frac ?? 0),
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
    const [_, modifier, value] = ast.PromiseLangTerminals.StringLiteralTerm.exec(sl.val)!;

    if (!value)
        throw Error('str lit unmatched??');

    let str = '';
    for (let i = 0; i < value.length; i++) {
        const c = value[i];
        str += c === '\\' ? unescapeChar(value[++i]!) : c;
    }

    return {
        modifiers: modifier ?? '',
        binary: new Uint32Array(new TextEncoder().encode(str)),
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

    return `${lt}${v.promises.map(p => p.$cstNode?.text).join(' ')}${gt}`;
};

export const getVerificationPointPostLabeler = (v: VerificationPoint, escaped: boolean): string => {
    const lt = escaped ? '&lt;' : '<';
    const gt = escaped ? '&gt;' : '>';

    return `${lt}/${gt}`;
};

export const zero = <T extends BuiltinNumericTypeNames>(numT: T): `0${T}` => `0${numT}`;
