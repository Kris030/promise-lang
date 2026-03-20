import "./promise-lang"

terminal BooleanLiteral returns boolean: /true|false/;

terminal FloatLiteral: /\d*\.\d+/;
terminal IntLiteral returns number: /\d+/;

terminal CharLiteral: /'(\\[nrt0\\]|[^\n\r\\])'/;
terminal StringLiteral: /r?z?"[^\n\r]*"/;

// TODO: MemberAccessExpr
// TODO: IndexerExpr

Expression:
    PrefixUnaryExpr |
    PostfixExpr     |
    BinaryExpr
;

// PostfixExpr:
//     PrimaryExpr ({infer PostfixExpr.left=current} suffixes+=PostfixExprSuffix)*
// ;

// PostfixExprSuffix:
//     MemberAccessExprSuffix |
//     CallExprSuffix         |
//     IndexerExprSuffix
// ;

// MemberAccessExprSuffix:
//     '.' member=[StructMemberDeclaration]
// ;

// CallExprSuffix:
//     '(' ')' |
//     '(' args+=Expression (',' args+=Expression)* ','? ')'
// ;

// IndexerExprSuffix:
//     '[' index=Expression ']'
// ;

// PrefixUnaryExpr:
//     op=('!' | '~' | '+' | '-')
//     expr=Expression
// ;

// infix BinaryExpr on PrimaryExpr:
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
    Literal            |
    PathExpression
;

PathExpression:
    variable=([VariableDeclaration] | [FunctionParameter])
;

Literal:
    FloatLiteral   |
    IntLiteral     |
    CharLiteral    |
    StringLiteral  |
    BooleanLiteral |
    StructLiteral |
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

PostfixExpr infers Expression:
    PrimaryExpr ({infer PostfixExpr.left=current} suffixes+=PostfixSuffix)*
;

PostfixSuffix:
    MemberAccessSuffix |
    CallSuffix         |
    IndexerSuffix
;

MemberAccessSuffix:
    '.' member=[StructMemberDeclaration]
;

CallSuffix:
    '(' ')' |
    '(' args+=Expression (',' args+=Expression)* ','? ')'
;

IndexerSuffix:
    '[' index=Expression ']'
;
