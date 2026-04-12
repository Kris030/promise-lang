import "./promise-lang"

terminal BooleanLiteralTerm returns boolean: /(true|false)/;

terminal FloatLiteralTerm: /(\d*)\.(\d+)(f32|f64)?|(\d+)(f32|f64)/;
terminal IntLiteralTerm: /(\d+)(usize|isize|u8|u16|u32|u64|u128|i8|i16|i32|i64|i128)?/;

terminal CharLiteralTerm: /'(\\[nrt0\\]|[^\n\r\\])'/;

// source: https://gist.github.com/cellularmitosis/6fd5fc2a65225364f72d3574abd9d5d5
terminal StringLiteralTerm: /(rz|zr|z|r)?"([^"\\]|\\[\s\S])*"/;

terminal ID: /[_a-zA-Z][\w_]*/;
// TODO: terminal FQN: ID ('::' ID)*;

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
    '.' member=[StructMemberDeclaration]
;

IndexExprSuffix:
    '[' idx=Expression ']'
;

CallExprSuffix:
    '(' (args+=Expression (',' args+=Expression)* ','?)? ')'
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
    ElementReferenceExpr |
    PromiseSubjectReference |
    Literal
;

terminal PromiseSubjectVariable: '$';

ElementReferenceExpr:
    element=[NamedElementDecl:ID]
;

PromiseSubjectReference:
    {infer PromiseSubjectReference} '$'
;

BooleanLiteral:
    val=BooleanLiteralTerm
;

FloatLiteral:
    val=FloatLiteralTerm
;

StringLiteral:
    val=StringLiteralTerm
;

CharLiteral:
    val=CharLiteralTerm
;

IntLiteral:
    val=IntLiteralTerm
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
    '{' (members+=StructLiteralMember (',' members+=StructLiteralMember)* ','?)? '}'
;

ArrayLiteral:
    '[' (elements+=Expression (',' elements+=Expression)* ','?)? ']'
;

PrefixUnaryExpr:
    op=('!' | '~' | '+' | '-')
    expr=Expression
;

PromiseCheckExpr:
    '#' var=ElementReferenceExpr ('?' promises+=[NamedPromiseDeclaration:ID])+
;
