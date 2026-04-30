import "./promise-lang"

ArrayType returns ArrayType:
    '[' elemTy=TySpec ';' size=Expression ']'
;
FunctionType returns FunctionType:
    '(' (args+=TySpec (',' args+=TySpec)* ','?)? ')' '->' ret=TySpec
;

TySpecStructRef returns TySpecStructRef:
    struct=[StructDeclaration:ID]
;

TySpec returns TySpec:
    ty=(TySpecStructRef | ArrayType | FunctionType)
    
    ('#' promises+=PromiseAttachment)*
;
