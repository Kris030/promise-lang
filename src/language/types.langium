import "./promise-lang"

ArrayType:
    '[' ty=TyName ';' size=IntLiteral ']'
;

TyName:
    structTy=[StructDeclaration] |
    arrTy=ArrayType
;
