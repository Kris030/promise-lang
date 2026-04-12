import { BuiltinFloatTypeNames, BuiltinIntegerTypeNames } from './builtins.js';
import * as ast from '../../gen/language/generated/ast.js';

export const toFQN = (el: ast.StructDeclaration | ast.FunctionDefinition): `${string}::${string}` =>
    `${el.$document?.uri}::${el.name}`;

export const parseIntLit = (il: ast.IntLiteral): {
    intType: BuiltinIntegerTypeNames;
    num: number;
} => {
    // has to succeed, otherwise it couldn't have been parsed as an int literal
    const [_, num, type] = ast.PromiseLangTerminals.IntLiteralTerm.exec(il.val)!;

    if (!num || !type)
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

    if (!whole)
        throw Error('float lit unmatched??');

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
    binary: Uint8Array<ArrayBuffer>;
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
        binary: new TextEncoder().encode(str),
    };
};

export const parseCharLit = (cl: ast.CharLiteral): {
    binary: Uint8Array<ArrayBuffer>;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, value] = ast.PromiseLangTerminals.CharLiteralTerm.exec(cl.val)!;

    if (!value)
        throw Error('char lit unmatched??');

    const c = value[0] === '\\' ? unescapeChar(value[1]!) : value[0];

    return {
        binary: new TextEncoder().encode(c),
    };
};

export type StripStringPrefix<
    Prefix extends string,
    String extends string
> =
    String extends `${Prefix}${infer R}` ? R : never;
