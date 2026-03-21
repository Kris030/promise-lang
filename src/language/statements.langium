import "./promise-lang"

ReturnStmt:
    'return' (expr=Expression)? ';'
;

ElseStmt:
    '{'
        (stmts+=Statement)*
    '}'
;

IfStmt:
    'if' '(' condition=Expression ')' '{'
        (stmts+=Statement)*
    '}'

    ('else' (elif=IfStmt | ElseStmt))?
;

LoopStmt:
    'loop' '{'
        (stmts+=Statement)*
    '}'
;

WhileLoopStmt:
    'while' '(' condition=Expression ')' '{'
        (stmts+=Statement)*
    '}'
;

BlockStmt:
    '{' (statements+=Statement)* '}'
;

AssignmentStmt:
    left=Expression '=' val=Expression ';'
;

Statement:
    AssignmentStmt |
    WhileLoopStmt  |
    Declaration    |
    ReturnStmt     |
    BlockStmt      |
    LoopStmt       |
    IfStmt
;
