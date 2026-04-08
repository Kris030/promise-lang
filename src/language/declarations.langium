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

StructMemberDeclaration<promise>:
    name=ID ':' ty=TySpec<promise>
;

StructDeclaration:
    'struct' name=ID
    (
        ';' |
        '{' (members+=StructMemberDeclaration<false> (',' members+=StructMemberDeclaration<false>)* ','?)? '}'
    )
;

VariableDeclaration:
    'let' name=ID ':' ty=TySpec<true> '=' initial=Expression ';'
;

ParameterDeclaration<promise>:
    name=ID ':' ty=TySpec<promise>
;

FunctionDefinition:
    'fn' name=ID 

    '('(parameters+=ParameterDeclaration<true> (',' parameters+=ParameterDeclaration<true>)* ','?)? ')'

    '->' returnTy=TySpec<true>

    stmts=BlockStmt
;

NamedPromiseDeclaration:
    'promise' ty=TySpec<true> name=ID

    ('(' (args+=ParameterDeclaration<true> (',' args+=ParameterDeclaration<true>)* ','?)? ')' )?

    (
        '{' Expression '}' |
        '=>' Expression ';'
    )
;
