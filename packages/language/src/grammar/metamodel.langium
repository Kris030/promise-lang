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

interface Callable extends Declaration {
    parameters: ParameterDeclaration[];
}

interface NamedPromiseDeclaration extends Callable {
    expr: Expression;
    ty: TySpec;
}
interface VariableDeclaration extends Declaration, Statement {
    ty?: TySpec;
    initial: Expression;
}
interface FunctionDefinition extends Callable {
    effectful: boolean;
    stmts: BlockStmt | 'native';
    returnTy?: TySpec;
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
    promises: PromiseAttachment[];
}

interface ArrayType extends Element {
    elemTy: TySpec;
    size?: Expression;
}

interface FunctionType extends Element {
    effectful: boolean;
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

interface PromiseAttachment extends Element {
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
interface LoopLabel extends NamedElement {
}
interface LoopStmt extends Statement {
    label?: LoopLabel;
    block: BlockStmt;
}
interface WhileLoopStmt extends Statement {
    label?: LoopLabel;
    condition: Expression;
    block: BlockStmt;
}
interface BlockStmt extends Statement {
    stmts: (Statement | Declaration)[];
}
interface AssignmentStmt extends Statement {
    left: Expression;
    val: Expression;
}
interface ExpressionStmt extends Statement {
    discardReturn: boolean;
    expr: Expression;
}
interface AssertStmt extends Statement {
    expr: Expression;
}
interface ContinueStmt extends Statement {
    label?: @LoopLabel;
}
interface BreakStmt extends Statement {
    label?: @LoopLabel;
}

interface Literal extends Expression {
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

interface ArrayLitRepeat extends Element {
    toFill: boolean;
    repeatCount: Expression;
}
interface ArrayLiteral extends Literal {
    elements: Expression[];
    repeat?: ArrayLitRepeat;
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
    operator: '!' | '~' | '+' | '-';
    expr: Expression;
}

interface PromiseCheckExpr extends Expression {
    var: ElementReferenceExpr;
    promises: PromiseAttachment[];
}

type ReferableDecl = StructMemberDeclaration |
                     ParameterDeclaration    |
                     VariableDeclaration     |
                     Callable;

interface PromiseSubjectReference extends Expression {
}

interface ElementReferenceExpr extends Expression {
    element: @ReferableDecl;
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
    operator: '>=' | '&&'  | '||' | // '..' | '..=' |
              '==' | '!=' | '<' | '>' | '<=' |
              '>>' | '<<' | '&' | '^' | '|' |
              '*' | '/' | '%' | '+' | '-' |
              'w*' | 's*' | 'w+' | 's+' | 'w-' | 's-';
    right: Expression;
}

interface CastExpr extends Expression {
    expr: Expression;
    to: TySpec;
}

// TODO: memberRef: @StructMemberDeclaration
interface ArraySizeExpr extends Expression {
    subject: Expression | TySpec;
    memberRef?: @StructMemberDeclaration;
}

interface CreateArrayExpr extends Expression {
    default: Expression;
    size: Expression;
    withFn: boolean;
}
