import "./promise-lang"
import "./metamodel"

ArrayType returns ArrayType:
    '[' elemTy=TySpec ';' size=IntLiteral ']'
;
FunctionType returns FunctionType:
    '(' (args+=TySpec (',' args+=TySpec)* ','?)? ')' '->' ret=TySpec
;

TyAttachedPromise returns TyAttachedPromise:
    attachment=(
        NamedPromiseAttachment |
        AnonymPromiseAttachment
    )
;
NamedPromiseAttachment returns NamedPromiseAttachment:
    promise=[NamedPromiseDeclaration:ID]
    (
        '(' (args+=Expression (',' args+=Expression)* ','?)? ')'
    )?
;
AnonymPromiseAttachment returns AnonymPromiseAttachment:
    '{' expr=Expression '}'
;

TySpecStructRef returns TySpecStructRef:
    struct=[StructDeclaration:ID]
;

TySpec returns TySpec:
    ty=(TySpecStructRef | ArrayType | FunctionType)
    
    ('#' promises+=TyAttachedPromise)*
;
