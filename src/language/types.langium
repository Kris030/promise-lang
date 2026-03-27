import "./promise-lang"

ArrayType:
    '[' ty=TySpec ';' size=IntLiteral ']'
;

TyAttachedPromise:
    (
        promise=[NamedPromiseDeclaration:ID]
        (
            '(' (args+=Expression (',' args+=Expression)* ','?)? ')'
        )?
    ) | (
        '{' anonym=Expression '}'
    )
;

TySpec:
    (
        structTy=[StructDeclaration] |
        arrTy=ArrayType
    )

    (
        '#'
        promises+=TyAttachedPromise
    )*
;
