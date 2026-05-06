import { BuiltinFloatTypeNames, BuiltinIntegerTypeNames } from './builtins.js';
import * as ast from './generated/ast.js';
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
    floatType: BuiltinFloatTypeNames;
    whole: number;
    frac: number;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, whole1, frac, type1, whole2, type2] = ast.PromiseLangTerminals.FloatLiteralTerm.exec(fl.val)!;

    const whole = whole1 ?? whole2;

    return {
        floatType: ((type1 ?? type2) as BuiltinFloatTypeNames | undefined) ?? 'f32',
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
export function getSizeTypeBits(): 8 | 16 | 32 | 64 | 128 {
    return 64;
}

export type FloatRoundingMode =
    'RNE' |
    'RNA' |
    'RTP' |
    'RTN' |
    'RTZ';

// TODO: fp rounding modes...?
export function getFloatRoundingMode(): FloatRoundingMode {
    return 'RNE';
}

export type StripStringPrefixT<
    Prefix extends string,
    String extends string
> =
    String extends `${Prefix}${infer R}` ? R : never;

export type ParseIntT<T> = T extends `${infer N extends number}` ? N : never
