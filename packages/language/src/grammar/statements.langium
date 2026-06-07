import "./promise-lang"

ReturnStmt returns ReturnStmt:
    'return' (expr=Expression)? ';'
;

IfStmt returns IfStmt:
    'if' '(' condition=Expression ')' block=BlockStmt

    ('else' else=(BlockStmt | IfStmt))?
;

LoopStmt returns LoopStmt:
    'loop' block=BlockStmt
;

WhileLoopStmt returns WhileLoopStmt:
    'while' '(' condition=Expression ')' block=BlockStmt
;

BlockStmt returns BlockStmt:
    '{' (stmts+=(Statement | Declaration))* '}'
;

AssignmentStmt returns AssignmentStmt:
    left=Expression '=' val=Expression ';'
;

ExpressionStmt returns ExpressionStmt:
    (discardReturn?='_' '=')? expr=Expression ';'
;

Statement returns Statement:
    ExpressionStmt |
    AssignmentStmt |
    WhileLoopStmt  |
    ReturnStmt     |
    BlockStmt      |
    LoopStmt       |
    IfStmt
;
