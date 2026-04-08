import "./promise-lang"

ArrayType<promise>:
    '[' ty=TySpec<promise> ';' size=IntLiteral ']'
;
FunctionType<promise>:
    '(' (args+=TySpec<promise>)* ')' '->' ret=TySpec<promise>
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

TySpec<promise>:
    (
        structTy=[StructDeclaration] |
        arrTy=ArrayType<promise> |
        fnTy=FunctionType<promise>
    )

    (<promise>
        ('#' promises+=TyAttachedPromise)*
    )
;
