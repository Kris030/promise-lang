import "./promise-lang"

ReturnStmt returns ReturnStmt:
    'return' (expr=Expression)? ';'
;

IfStmt returns IfStmt:
    'if' '(' condition=Expression ')' block=BlockStmt

    ('else' else=(BlockStmt | IfStmt))?
;

LoopLabel returns LoopLabel:
    name=ID ':'
;

LoopStmt returns LoopStmt:
    (label=LoopLabel)? 'loop' block=BlockStmt
;

WhileLoopStmt returns WhileLoopStmt:
    (label=LoopLabel)? 'while' '(' condition=Expression ')' block=BlockStmt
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

ContinueStmt returns ContinueStmt:
    'continue' (label=[LoopLabel:ID])? ';'
;

BreakStmt returns BreakStmt:
    'break' (label=[LoopLabel:ID])? ';'
;

AssertStmt returns AssertStmt:
    'assert' expr=Expression ';'
;

Statement returns Statement:
    ExpressionStmt |
    AssignmentStmt |
    WhileLoopStmt  |
    ContinueStmt   |
    ReturnStmt     |
    AssertStmt     |
    BlockStmt      |
    BreakStmt      |
    LoopStmt       |
    IfStmt
;
