import "./promise-lang"

terminal BooleanLiteralTerm returns boolean: /(true|false)/;

terminal FloatLiteralTerm: /(-)?(\d*)\.(\d+)(f32|f64)?|(-)?(\d+)(f32|f64)/;
terminal IntLiteralTerm: /(-)?(\d+)(usize|isize|u8|u16|u32|u64|u128|i8|i16|i32|i64|i128)?/;

terminal CharLiteralTerm: /'(\\[nrt0\\]|[^\n\r\\])'/;

// source: https://gist.github.com/cellularmitosis/6fd5fc2a65225364f72d3574abd9d5d5
terminal StringLiteralTerm: /(rz|zr|z|r)?"(([^"\\]|\\[\s\S])*)"/;

terminal ID: /[_a-zA-Z][\w_]*/;
// TODO: terminal FQN: ID ('::' ID)*;

Expression returns Expression:
    PrefixUnaryExpr |
    BinaryExpr
;

PostfixExpr returns PostfixExpr:
    PrimaryExpr ({PostfixExpr.left=current} suffix=PostfixExprSuffix)*
;

PostfixExprSuffix returns PostfixExprSuffix:
    MemberAccessSuffix |
    IndexExprSuffix  |
    CallExprSuffix
;

MemberAccessSuffix returns MemberAccessSuffix:
    '.' member=[StructMemberDeclaration:ID]
;

IndexExprSuffix returns IndexExprSuffix:
    '[' idx=Expression ']'
;

fragment ArgumentExpressionList:
    '(' (args+=Expression (',' args+=Expression)* ','?)? ')'
;

CallExprSuffix returns CallExprSuffix:
    ArgumentExpressionList
;

// TODO: non-overflowing operators: +?, -?, *?
infix BinaryExpr on PostfixExpr returns BinaryExpr:
    '*' | 'w*' | 's*' | '/' | '%'
    > '+' | 'w+' | 's+' | '-' | 'w-' | 's-'
    > '>>' | '<<'
    > '&'
    > '^'
    > '|'
    > '==' | '!=' | '<' | '>' | '<=' | '>='
    > '&&'
    > '||'
    // > '..' | '..='
;

PrimaryExpr returns Expression:
    PromiseSubjectReference |
    ElementReferenceExpr    |
    ArraySizeExpression     |
    '(' Expression ')'      |
    PromiseCheckExpr        |
    CreateArrayExpr         |
    CastExpression          |
    Literal
;

terminal PromiseSubjectVariable: '$';

ElementReferenceExpr returns ElementReferenceExpr:
    element=[ReferableDecl:ID]
;

PromiseSubjectReference returns PromiseSubjectReference:
    {PromiseSubjectReference} '$'
;

BooleanLiteral returns BooleanLiteral:
    val=BooleanLiteralTerm
;

FloatLiteral returns FloatLiteral:
    val=FloatLiteralTerm
;

StringLiteral returns StringLiteral:
    val=StringLiteralTerm
;

CharLiteral returns CharLiteral:
    val=CharLiteralTerm
;

IntLiteral returns IntLiteral:
    val=IntLiteralTerm
;

Literal returns Literal:
    BooleanLiteral |
    StringLiteral  |
    StructLiteral  |
    FloatLiteral   |
    ArrayLiteral   |
    CharLiteral    |
    IntLiteral
;

StructLiteralMember returns StructLiteralMember:
    member=[StructMemberDeclaration:ID] ':' value=Expression
;

StructLiteral returns StructLiteral:
    ty=[StructDeclaration:ID] 
    '{' (members+=StructLiteralMember (',' members+=StructLiteralMember)* ','?)? '}'
;

ArrayLitRepeat returns ArrayLitRepeat:
    'repeat'
    (toFill?='to' 'fill')?
    repeatCount=Expression
;

ArrayLiteral returns ArrayLiteral:
    '[' (
        elements+=Expression 
        (',' elements+=Expression)*

        (',' | repeat=ArrayLitRepeat)? 
    )? ']'
;

PrefixUnaryExpr returns PrefixUnaryExpr:
    operator=('!' | '~' | '+' | '-')
    expr=Expression
;

// TODO: syntax is opposite of attachments on tyspecs, not intuitive
PromiseCheckExpr returns PromiseCheckExpr:
    '#' var=ElementReferenceExpr ('?' promises+=PromiseAttachment)+
;

ArraySizeExpression returns ArraySizeExpression:
    'array_size' '(' (
        (
            (subject=Expression) | 
            ('type' subject=TySpec )
        )

        ('::' memberRef=[StructMemberDeclaration:ID])?
    ) ')'
;

CreateArrayExpr returns CreateArrayExpr:
    'create_array' '(' (default=Expression) ')'
;

CastExpression returns CastExpression:
    'cast' '(' expr=Expression ',' to=TySpec ')'
;
