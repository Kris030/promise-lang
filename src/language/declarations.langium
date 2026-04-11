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
    name=ID ':' ty=TySpec<false>
;

StructDeclaration:
    'struct' name=ID
    (
        ';' |
        '{' (members+=StructMemberDeclaration (',' members+=StructMemberDeclaration)* ','?)? '}'
    )
;

VariableDeclaration:
    'let' name=ID ':' ty=TySpec<true> '=' initial=Expression ';'
;

ParameterDeclaration:
    name=ID ':' ty=TySpec<true>
;

FunctionDefinition:
    'fn' name=ID 

    '('(parameters+=ParameterDeclaration (',' parameters+=ParameterDeclaration)* ','?)? ')'

    '->' returnTy=TySpec<true>

    stmts=BlockStmt
;

NamedPromiseDeclaration:
    // TODO: allow promises in promises?
    'promise' ty=TySpec<true> name=ID

    ('(' (args+=ParameterDeclaration (',' args+=ParameterDeclaration)* ','?)? ')' )?

    (
        '{' Expression '}' |
        '=>' Expression ';'
    )
;
