import "./promise-lang"

ArrayType:
    '[' ty=TyName ';' size=IntLiteral ']'
;

TyAttachedPromise:
    promise=[NamedPromiseDeclaration:ID]
    (
        '(' ')' |
        '(' args+=Expression (',' args+=Expression)* ','? ')'
    )?
;

TyName:
    (
        structTy=[StructDeclaration] |
        arrTy=ArrayType
    )

    (
        '#'
        promises+=TyAttachedPromise
    )*
;
