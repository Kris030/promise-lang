import "./promise-lang"

terminal BooleanLiteral returns boolean: /true|false/;

terminal FloatLiteral: /\d*\.\d+/;
terminal IntLiteral returns number: /\d+/;

terminal CharLiteral: /'(\\[nrt0\\]|[^\n\r\\])'/;

// TODO: without negative lookbehind
terminal StringLiteral: /(rz|zr|z|r)?"([^\n\r]|\\")*?(?<!\\)"/;

terminal ID: /[_a-zA-Z][\w_]*/;

Expression:
    PrefixUnaryExpr |
    BinaryExpr
;

PostfixExpr infers Expression:
    PrimaryExpr ({infer PostfixExpr.left=current} suffix=PostfixExprSuffix)*
;

PostfixExprSuffix:
    MemberAccessExpr |
    IndexExprSuffix  |
    CallExprSuffix
;

MemberAccessExpr:
    '.' member=ID
;

IndexExprSuffix:
    '[' idx=Expression ']'
;

CallExprSuffix:
    '(' ')' |
    '(' args+=Expression (',' args+=Expression)* ','? ')'
;

infix BinaryExpr on PostfixExpr:
    '*' | '/' | '%'
    > '+' | '-'
    > '>>' | '<<'
    > '&'
    > '^'
    > '|'
    > '==' | '!=' | '<' | '>' | '<=' | '>='
    > '&&'
    > '||'
    > '..' | '..='
;

PrimaryExpr infers Expression:
    '(' Expression ')' |
    PromiseCheckExpr   |
    PathExpr           |
    Literal
;

terminal PromiseSubjectVariable: '$';

// TODO: remove common prefixes
PathExpr:
    variable=(
        [NamedPromiseDeclarationParameter] |
        [VariableDeclaration]              |
        [FunctionParameter]
    ) |
    promiseSubject?=PromiseSubjectVariable
;

Literal:
    BooleanLiteral |
    StringLiteral  |
    StructLiteral  |
    FloatLiteral   |
    ArrayLiteral   |
    CharLiteral    |
    IntLiteral
;

StructLiteralMember:
    member=[StructMemberDeclaration] ':' value=Expression
;

StructLiteral:
    ty=[StructDeclaration] 
    (
        '{' '}' |
        '{' members+=StructLiteralMember (',' members+=StructLiteralMember)* ','? '}'
    )
;

ArrayLiteral:
    '[' ']' |
    '[' elements+=Expression (',' elements+=Expression)* ','? ']'
;

PrefixUnaryExpr:
    op=('!' | '~' | '+' | '-')
    expr=Expression
;

PromiseCheckExpr:
    '#' var=PathExpr ('?' promises+=[NamedPromiseDeclaration:ID])+
;
