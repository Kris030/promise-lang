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

FunctionDefinition returns FunctionDefinition:
    'fn' name=ID 

    '('(parameters+=ParameterDeclaration (',' parameters+=ParameterDeclaration)* ','?)? ')'

    ('->' returnTy=TySpec)?

    stmts=BlockStmt
;

NamedPromiseDeclaration returns NamedPromiseDeclaration:
    'promise' ty=TySpec name=ID

    ('(' (args+=ParameterDeclaration (',' args+=ParameterDeclaration)* ','?)? ')' )?

    (
        '{' expr=Expression '}' |
        '=>' expr=Expression ';'
    )
;
