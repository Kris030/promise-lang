import "./promise-lang"

Declaration:
    NamedPromiseDeclaration |
    VariableDeclaration     |
    FunctionDefinition      |
    StructDeclaration
;

StructMemberDeclaration:
    name=ID ':' ty=TyName
;

StructDeclaration:
    'struct' name=ID
    (
        ';' |
        '{' '}' |
        '{' members+=StructMemberDeclaration (',' members+=StructMemberDeclaration)* ','? '}'
    )
;

VariableDeclaration:
    'let' name=ID ':' ty=TyName '=' initial=Expression ';'
;

FunctionParameter:
    name=ID ':' ty=TyName
;

FunctionDefinition:
    'fn' name=ID 

    (
        '(' ')' |
        '('parameters+=FunctionParameter (',' parameters+=FunctionParameter)* ','? ')'
    )

    '{' (statements+=Statement)* '}'
;

NamedPromiseDeclarationParameter:
    name=ID ':' ty=TyName
;

NamedPromiseDeclaration:
    'promise' ty=TyName name=ID
    (
        '(' ')' |
        '(' args+=NamedPromiseDeclarationParameter (',' args+=NamedPromiseDeclarationParameter)* ','? ')'
    )?
    (
        '{' Expression '}' |
        '=>' Expression ';'
    )
;
