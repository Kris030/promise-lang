import "./promise-lang"

terminal BooleanLiteral returns boolean: /true|false/;

terminal FloatLiteral: /\d*\.\d+/;
terminal IntLiteral returns number: /\d+/;

terminal CharLiteral: /'(\\[nrt0\\]|[^\n\r\\])'/;

// TODO: without negative lookbehind
terminal StringLiteral: /(rz|zr|z|r)?"([^\n\r]|\\")*?(?<!\\)"/;

terminal ID: /[_a-zA-Z][\w_]*/;

// TODO: MemberAccessExpr
// TODO: IndexerExpr
// TODO: from expr
FunctionCall:
    func=[FunctionDefinition] 
    (
        '(' ')' |
        '(' args+=Expression (',' args+=Expression)* ','? ')'
    )
;

Expression:
    PrefixUnaryExpr |
    BinaryExpr
;

// infix BinaryExpr on PrimaryExpr:
infix BinaryExpr on PrimaryExpression:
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

PrimaryExpression infers Expression:
    '(' Expression ')'     |
    PromiseCheckExpression |
    PathExpression         |
    FunctionCall           |
    Literal
;

terminal PromiseSubjectVariable: '$';

// TODO: remove common prefixes
PathExpression:
    variable=(
        [NamedPromiseDeclarationParameter] |
        [VariableDeclaration]              |
        [FunctionParameter]
    ) |
    promiseSubject?=PromiseSubjectVariable
;

Literal:
    FloatLiteral   |
    IntLiteral     |
    CharLiteral    |
    StringLiteral  |
    BooleanLiteral |
    StructLiteral  |
    ArrayLiteral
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

PromiseCheckExpression:
    '#' var=PathExpression ('?' promises+=[NamedPromiseDeclaration:ID])+
;
