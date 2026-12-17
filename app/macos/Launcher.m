// Local Mac front end for the same signed-instance launcher used by the CLI.
#import <Cocoa/Cocoa.h>

static NSString *const title = @"枝间";
// Run outside the main queue. Only zhijian.mjs owns the service key and start/stop lock.
static NSURL *runLauncher(BOOL stopping, NSString **failure) {
    NSString *root = NSBundle.mainBundle.resourcePath;
    NSString *node = [NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:@"Contents/Helpers/node"];
    NSFileManager *files = NSFileManager.defaultManager;
    if (![files isExecutableFileAtPath:node]) {
        *failure = @"内置运行组件不可用，请重新下载完整的枝间应用。";
        return nil;
    }
    NSString *script = [root stringByAppendingPathComponent:@"app/zhijian.mjs"];
    if (![files isReadableFileAtPath:script]) {
        *failure = @"应用内的启动文件不完整，请重新安装枝间。";
        return nil;
    }
    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:node];
    task.currentDirectoryURL = [NSURL fileURLWithPath:root isDirectory:YES];
    task.arguments = @[script, stopping ? @"--stop" : @"--no-open"];
    NSMutableDictionary *env = [@{@"ZHIJIAN_TELEMETRY":@"false", @"PATH":@"/usr/bin:/bin:/usr/sbin:/sbin"} mutableCopy];
    for (NSString *key in @[@"HOME",@"TMPDIR",@"USER",@"LOGNAME",@"LANG",@"CODEX_HOME"]) {
        NSString *value = NSProcessInfo.processInfo.environment[key];
        if (value) env[key] = value;
    }
    task.environment = env;
    NSPipe *out = NSPipe.pipe;
    task.standardOutput = out;
    task.standardInput = NSFileHandle.fileHandleWithNullDevice;
    task.standardError = NSFileHandle.fileHandleWithNullDevice;
    if (![task launchAndReturnError:nil]) {
        *failure = @"无法运行本机启动器，请检查应用是否完整。";
        return nil;
    }
    [task waitUntilExit];
    if (task.terminationStatus != 0) {
        *failure = stopping ? @"未能确认服务已停止，请稍后重试。" : @"暂时无法打开本机服务。请稍后重试，或查看使用指南。";
        return nil;
    }
    if (stopping) return nil;
    NSString *reply = [[NSString alloc] initWithData:out.fileHandleForReading.readDataToEndOfFile encoding:NSUTF8StringEncoding];
    reply = [reply stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    for (NSInteger port=3002; port<=3032; port++) {
        NSString *local = [NSString stringWithFormat:@"http://127.0.0.1:%ld", (long)port];
        if ([reply isEqualToString:[NSString stringWithFormat:@"%@  %@",title,local]])
            return [NSURL URLWithString:[local stringByAppendingString:@"/"]];
    }
    *failure = @"没有确认到这个应用的本机地址，已取消打开。";
    return nil;
}

@interface ZhijianApp : NSObject <NSApplicationDelegate>
@property (strong) NSStatusItem *status;
@property (strong) NSMenuItem *openItem;
@property (strong) NSMenuItem *stopItem;
@property BOOL busy;
@property BOOL stopped;
@property NSTimeInterval lastOpen;
@end
@implementation ZhijianApp
- (void)notice:(NSString *)text {
    NSAlert *alert = [NSAlert new];
    alert.messageText = title;
    alert.informativeText = text;
    [alert addButtonWithTitle:@"好"];
    [NSApp activateIgnoringOtherApps:YES];
    [alert runModal];
}
- (void)showMaterial:(NSString *)name {
    NSString *file = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:name];
    NSURL *url = [NSURL fileURLWithPath:file];
    if (![NSFileManager.defaultManager fileExistsAtPath:file] || ![NSWorkspace.sharedWorkspace openURL:url])
        [self notice:@"未能打开随附的使用资料，请检查应用是否完整。"];
}
- (void)guide:(id)sender { [self showMaterial:@"快速上手.html"]; }
- (void)examples:(id)sender { [self showMaterial:@"preview.png"]; }
- (void)launch:(BOOL)stop {
    if (self.busy) return;
    self.busy = YES;
    self.openItem.enabled = NO;
    self.stopItem.enabled = NO;
    self.openItem.title = stop ? @"正在停止…" : @"正在打开…";
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSString *error = nil;
        NSURL *url = runLauncher(stop, &error);
        dispatch_async(dispatch_get_main_queue(), ^{
            self.busy = NO;
            self.openItem.enabled = YES;
            self.stopItem.enabled = YES;
            self.openItem.title = @"打开分工树";
            if (error) { [self notice:error]; return; }
            if (stop) { self.stopped = YES; [NSApp terminate:nil]; return; }
            self.lastOpen = NSProcessInfo.processInfo.systemUptime;
            if (![NSWorkspace.sharedWorkspace openURL:url])
                [self notice:@"服务已启动，但无法打开默认浏览器。请检查默认浏览器后重新打开分工树。"];
        });
    });
}
- (void)showTree:(id)sender { [self launch:NO]; }
- (void)stop:(id)sender { [self launch:YES]; }
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    if (NSProcessInfo.processInfo.systemUptime - self.lastOpen > 1.25) [self launch:NO];
    return NO;
}
- (void)applicationWillTerminate:(NSNotification *)notification {
    if (!self.stopped && !self.busy) {
        NSString *error = nil;
        runLauncher(YES, &error);
    }
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.status = [NSStatusBar.systemStatusBar statusItemWithLength:NSSquareStatusItemLength];
    NSImage *mark = [NSBundle.mainBundle imageForResource:@"Branch"];
    mark.template = YES;
    mark.size = NSMakeSize(18,18);
    self.status.button.image = mark;
    self.status.button.toolTip = title;
    [self.status.button setAccessibilityLabel:title];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
    menu.autoenablesItems = NO;
    NSMenuItem *heading = [menu addItemWithTitle:title action:nil keyEquivalent:@""];
    heading.enabled = NO;
    self.openItem = [menu addItemWithTitle:@"打开分工树" action:@selector(showTree:) keyEquivalent:@""];
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"快速上手" action:@selector(guide:) keyEquivalent:@""];
    [menu addItemWithTitle:@"示例截图" action:@selector(examples:) keyEquivalent:@""];
    [menu addItem:NSMenuItem.separatorItem];
    self.stopItem = [menu addItemWithTitle:@"停止服务并退出" action:@selector(stop:) keyEquivalent:@""];
    for (NSMenuItem *item in menu.itemArray) if (item.action) item.target = self;
    self.status.menu = menu;
    if ([NSProcessInfo.processInfo.arguments containsObject:@"--menu-only"]) return;
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    NSString *key = @"ReadOnlyWelcome1";
    if (![defaults boolForKey:key]) {
        NSAlert *welcome = [NSAlert new];
        welcome.messageText = @"欢迎使用枝间";
        welcome.informativeText = @"枝间会在默认浏览器中展示这台 Mac 上的 Codex 和 Claude Code 会话。初始隐藏原文，记录只在本机读取。请在可信的电脑上使用。\n\n此应用采用本地签名，未经 Apple 公证。请确认你从 ksdt5/zhijian 的 GitHub Releases 下载。";
        [welcome addButtonWithTitle:@"打开分工树"];
        [welcome addButtonWithTitle:@"退出"];
        [NSApp activateIgnoringOtherApps:YES];
        if ([welcome runModal] != NSAlertFirstButtonReturn) {
            self.stopped = YES;
            [NSApp terminate:nil];
            return;
        }
        [defaults setBool:YES forKey:key];
    }
    [self launch:NO];
}
@end

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc == 2 && strcmp(argv[1],"--stop") == 0) {
            NSString *error = nil;
            runLauncher(YES, &error);
            if (error) { fprintf(stderr,"%s\n",error.UTF8String); return 1; }
            return 0;
        }
        if (argc == 2 && strcmp(argv[1],"--check") == 0) {
            NSString *error = nil;
            NSURL *url = runLauncher(NO, &error);
            if (!url) { fprintf(stderr,"%s\n",error.UTF8String); return 1; }
            puts(url.absoluteString.UTF8String);
            return 0;
        }
        NSApplication *app = [NSApplication sharedApplication];
        ZhijianApp *delegate = [ZhijianApp new];
        app.delegate = delegate;
        [app run];
        return 0;
    }
}
