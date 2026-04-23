// TODO: metamodel

interface Element {
}

interface NamedElement extends Element {
    name: string;
}

interface Module extends Element {
    declarations: Declaration[];
}

interface Declaration extends NamedElement {
}

interface NamedPromiseDeclaration extends Declaration {
    ty: TySpec;
    args: ParameterDeclaration[];
    expr: Expression;
}
interface VariableDeclaration extends Declaration {
    ty: TySpec;
    initial: Expression;
}
interface FunctionDefinition extends Declaration {
    parameters: ParameterDeclaration[];
    returnTy: TySpec;
    stmts: BlockStmt;
}

interface StructDeclaration extends Declaration {
    members: StructMemberDeclaration[];
}

interface StructMemberDeclaration extends NamedElement {
    ty: TySpec;
}

interface TySpecStructRef extends Element {
    struct: @StructDeclaration;
}

interface TySpec extends Element {
    ty: TySpecStructRef | ArrayType | FunctionType;
    promises: TyAttachedPromise[];
}

interface ArrayType extends Element {
    elemTy: TySpec;
    size: IntLiteral;
}

interface FunctionType extends Element {
    args: TySpec[];
    ret: TySpec;
}

interface NamedPromiseAttachment extends Element {
    promise: @NamedPromiseDeclaration;
    args: Expression[];
}

interface AnonymPromiseAttachment extends Element {
    expr: Expression;
}

interface TyAttachedPromise extends Element {
    attachment: NamedPromiseAttachment | AnonymPromiseAttachment;
}

interface ParameterDeclaration extends NamedElement {
    ty: TySpec;
}

interface Statement extends Element {
}
interface ReturnStmt extends Statement {
    expr?: Expression;
}

interface IfStmt extends Statement {
    condition: Expression;
    block: BlockStmt;
    else?: BlockStmt | IfStmt;
}
interface LoopStmt extends Statement {
    block: BlockStmt;
}
interface WhileLoopStmt extends Statement {
    condition: Expression;
    block: BlockStmt;
}
interface BlockStmt extends Statement {
    stmts: Statement[];
}
interface AssignmentStmt extends Statement {
    left: Expression;
    val: Expression;
}

interface Literal extends Element {
}

interface BooleanLiteral extends Literal {
    val: boolean;
}
interface StringLiteral extends Literal {
    val: string;
}
interface FloatLiteral extends Literal {
    val: string;
}
interface CharLiteral extends Literal {
    val: string;
}
interface IntLiteral extends Literal {
    val: string;
}
interface ArrayLiteral extends Literal {
    elements: Expression[];
}
interface StructLiteral extends Literal {
    ty: @StructDeclaration;
    members: StructLiteralMember[];
}

interface StructLiteralMember extends Element {
    member: @StructMemberDeclaration;
    value: Expression;
}

interface Expression extends Element {
}

interface PrefixUnaryExpr extends Expression {
    op: '!' | '~' | '+' | '-';
    expr: Expression;
}

interface PromiseCheckExpr extends Expression {
    var: ElementReferenceExpr;
    promises: @NamedPromiseDeclaration[];
}

type NamedElementDecl = ParameterDeclaration |
                        VariableDeclaration  |
                        FunctionDefinition;

interface ElementReferenceExpr extends Element {
    element: @NamedElementDecl;
}

interface PostfixExpr extends Expression {
    left: Expression;
    suffix: PostfixExprSuffix;
}

type PostfixExprSuffix = MemberAccessSuffix |
                         IndexExprSuffix |
                         CallExprSuffix;

interface MemberAccessSuffix extends Element {
    member: @StructMemberDeclaration;
}

interface IndexExprSuffix extends Element {
    idx: Expression;
}

interface CallExprSuffix extends Element {
    args: Expression[];
}

interface BinaryExpr extends Expression {
    left: Expression;
    operator: '>=' | '&&'  | '||' | '..' | '..=' |
              '==' | '!=' | '<' | '>' | '<=' |
              '>>' | '<<' | '&' | '^' | '|' |
              '*' | '/' | '%' | '+' | '-';
    right: Expression;
}

interface CastExpression extends Expression {
    expr: Expression;
    to: TySpec;
}
interface ArraySizeExpression extends Expression {
    expr: Expression;
}
