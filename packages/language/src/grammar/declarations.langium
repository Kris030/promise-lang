import "./promise-lang"

Declaration returns Declaration:
    NamedPromiseDeclaration |
    VariableDeclaration     |
    FunctionDefinition      |
    StructDeclaration
;

StructMemberDeclaration returns StructMemberDeclaration:
    name=ID ':' ty=TySpec
;

StructDeclaration returns StructDeclaration:
    'struct' name=ID
    (
        ';' |
        '{' (members+=StructMemberDeclaration (',' members+=StructMemberDeclaration)* ','?)? '}'
    )
;

VariableDeclaration returns VariableDeclaration:
    'let' name=ID (':' ty=TySpec)? '=' initial=Expression ';'
;

ParameterDeclaration returns ParameterDeclaration:
    name=ID ':' ty=TySpec
;

fragment ParameterDeclarationList:
    '(' (parameters+=ParameterDeclaration (',' parameters+=ParameterDeclaration)* ','?)? ')'
;

FunctionDefinition returns FunctionDefinition:
    (effectful?='eff')? 'fn' name=ID

    ParameterDeclarationList

    ('->' returnTy=TySpec)?

    (stmts=BlockStmt | stmts='native' ';')
;

NamedPromiseDeclaration returns NamedPromiseDeclaration:
    'promise' ty=TySpec name=ID

    ParameterDeclarationList?

    (
        '{' expr=Expression '}' |
        '=>' expr=Expression ';'
    )
;
