// Rasterize the existing 24-unit tree mark from web/components/zhijian/icons.tsx.
#import <Cocoa/Cocoa.h>

static void draw(CGContextRef c, CGFloat size, BOOL mono) {
    CGContextScaleCTM(c,size/1024,size/1024);
    CGContextTranslateCTM(c,0,1024);
    CGContextScaleCTM(c,1,-1);
    if(!mono) {
        CGPathRef frame = CGPathCreateWithRoundedRect(CGRectMake(94,94,836,836),185,185,NULL);
        CGColorSpaceRef rgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextSaveGState(c);
        CGColorRef shadow = CGColorCreateGenericRGB(.19,.12,.08,.22);
        CGContextSetShadowWithColor(c,CGSizeMake(0,-13),27,shadow);
        CGContextAddPath(c,frame);
        CGContextSetRGBFillColor(c,1,.99,.96,1);
        CGContextFillPath(c);
        CGContextRestoreGState(c);
        CGColorRelease(shadow);
        CGContextSaveGState(c);
        CGContextAddPath(c,frame);
        CGContextClip(c);
        CGFloat colors[] = {1,.993,.977,1,.96,.925,.87,1};
        CGGradientRef g = CGGradientCreateWithColorComponents(rgb,colors,NULL,2);
        CGContextDrawLinearGradient(c,g,CGPointMake(380,90),CGPointMake(620,940),0);
        CGGradientRelease(g);
        CGColorSpaceRelease(rgb);
        CGContextRestoreGState(c);
        CGContextAddPath(c,frame);
        CGContextSetLineWidth(c,3);
        CGContextSetRGBStrokeColor(c,.55,.4,.30,.18);
        CGContextStrokePath(c);
        CGPathRelease(frame);
    }
    CGFloat extent = mono ? 1024 : 675;
    CGContextTranslateCTM(c,(1024-extent)/2,(1024-extent)/2+(mono?0:10));
    CGContextScaleCTM(c,extent/24,extent/24);
    if (mono) CGContextSetRGBStrokeColor(c,0,0,0,1);
    else CGContextSetRGBStrokeColor(c,.67,.30,.16,1);
    CGContextSetLineCap(c,kCGLineCapRound);
    CGContextSetLineWidth(c,mono?1.95:1.68);
    CGContextMoveToPoint(c,12,19); CGContextAddLineToPoint(c,12,5);
    CGContextMoveToPoint(c,12,17); CGContextAddCurveToPoint(c,12,11,3,12,3,7);
    CGContextMoveToPoint(c,12,17); CGContextAddCurveToPoint(c,12,11,21,12,21,7);
    CGContextStrokePath(c);
    for (NSValue *v in @[[NSValue valueWithPoint:NSMakePoint(3,5.5)],[NSValue valueWithPoint:NSMakePoint(21,5.5)],[NSValue valueWithPoint:NSMakePoint(12,3.5)],[NSValue valueWithPoint:NSMakePoint(12,20.5)]]) {
        NSPoint p=v.pointValue;
        CGContextStrokeEllipseInRect(c,CGRectMake(p.x-1.5,p.y-1.5,3,3));
    }
}
int main(int argc, char **argv) {
    @autoreleasepool {
        int n=atoi(argv[1]);
        CGColorSpaceRef rgb=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef c=CGBitmapContextCreate(NULL,n,n,8,n*4,rgb,(CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        draw(c,n,argc>3);
        CGImageRef image=CGBitmapContextCreateImage(c);
        NSData *data=[[[NSBitmapImageRep alloc] initWithCGImage:image] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        return [data writeToFile:[NSString stringWithUTF8String:argv[2]] atomically:YES]?0:1;
    }
}
