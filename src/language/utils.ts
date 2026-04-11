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

    return {
        floatType: ((type1 ?? type2) as BuiltinFloatTypeNames | undefined) ?? 'f32',
        whole: Number(whole1 ?? whole2),
        frac: Number(frac ?? 0),
    };
};

export const parseStrLit = (sl: ast.StringLiteral): {
    modifiers: string;
    binary: Buffer<ArrayBuffer>;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, modifier, value] = ast.PromiseLangTerminals.StringLiteralTerm.exec(sl.val)!;

    // TODO: de-escape value

    return {
        modifiers: modifier ?? '',
        binary: Buffer.from(value!, 'utf-8'),
    };
};

export const parseCharLit = (cl: ast.CharLiteral): {
    binary: Buffer<ArrayBuffer>;
} => {
    // has to succeed, otherwise it couldn't have been parsed as a float literal
    const [_, value] = ast.PromiseLangTerminals.CharLiteralTerm.exec(cl.val)!;

    return {
        binary: Buffer.from(value!, 'utf-8'),
    };
};

export type StripStringPrefix<Prefix extends string, Str extends string> = Str extends `${Prefix}${infer R}` ? R : never;
