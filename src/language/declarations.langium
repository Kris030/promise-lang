import "./promise-lang"

type NamedElementDecl = ParameterDeclaration |
                        VariableDeclaration  |
                        FunctionDefinition;

Declaration:
    NamedPromiseDeclaration |
    VariableDeclaration     |
    FunctionDefinition      |
    StructDeclaration
;

StructMemberDeclaration:
    name=ID ':' ty=TySpec
;

StructDeclaration:
    'struct' name=ID
    (
        ';' |
        '{' (members+=StructMemberDeclaration (',' members+=StructMemberDeclaration)* ','?)? '}'
    )
;

VariableDeclaration:
    'let' name=ID ':' ty=TySpec '=' initial=Expression ';'
;

ParameterDeclaration:
    name=ID ':' ty=TySpec
;

FunctionDefinition:
    'fn' name=ID 

    '('(parameters+=ParameterDeclaration (',' parameters+=ParameterDeclaration)* ','?)? ')'

    stmts=BlockStmt
;

NamedPromiseDeclaration:
    'promise' ty=TySpec name=ID

    ('(' (args+=ParameterDeclaration (',' args+=ParameterDeclaration)* ','?)? ')' )?

    (
        '{' Expression '}' |
        '=>' Expression ';'
    )
;
