// NekoYomi's native host uses stdin/stdout pipes. Credentials never enter argv.
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <unistd.h>

static int lock_until_eof(const char *path) {
    int fd = open(path, O_RDWR | O_CREAT | O_NOFOLLOW, 0600);
    if (fd < 0 || flock(fd, LOCK_EX) < 0) return 1;
    if (puts("locked") < 0 || fflush(stdout) != 0) return 1;
    char ignored;
    ssize_t n;
    do { n = read(STDIN_FILENO, &ignored, 1); } while (n > 0 || (n < 0 && errno == EINTR));
    return close(fd) < 0;
}

static int report_status(OSStatus status) {
    if (status == errSecSuccess) return 0;
    fprintf(stderr, "Keychain OSStatus %d\n", (int)status);
    return 1;
}

int main(int argc, char **argv) {
    if (argc == 3 && !strcmp(argv[1], "lock")) return lock_until_eof(argv[2]);
    if (argc != 2) return 2;
    CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, CFSTR("com.nekoyomi.chatgpt.authorization"));
    CFDictionarySetValue(query, kSecAttrAccount, CFSTR("NekoYomi"));

    if (!strcmp(argv[1], "read")) {
        CFTypeRef value = NULL;
        CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
        OSStatus status = SecItemCopyMatching(query, &value);
        CFRelease(query);
        if (status == errSecItemNotFound) return 0;
        if (status != errSecSuccess) return report_status(status);
        CFDataRef data = (CFDataRef)value;
        size_t length = (size_t)CFDataGetLength(data);
        int failed = fwrite(CFDataGetBytePtr(data), 1, length, stdout) != length;
        CFRelease(value);
        return failed;
    }
    if (strcmp(argv[1], "write")) { CFRelease(query); return 2; }

    CFMutableDataRef input = CFDataCreateMutable(NULL, 0);
    UInt8 buffer[8192];
    size_t size;
    while ((size = fread(buffer, 1, sizeof(buffer), stdin)) > 0) {
        CFDataAppendBytes(input, buffer, (CFIndex)size);
    }
    if (ferror(stdin) || CFDataGetLength(input) == 0) {
        CFRelease(input); CFRelease(query); return 1;
    }
    CFMutableDictionaryRef update = CFDictionaryCreateMutable(NULL, 0,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CFDictionarySetValue(update, kSecValueData, input);
    OSStatus status = SecItemUpdate(query, update);
    if (status == errSecItemNotFound) {
        CFDictionarySetValue(query, kSecValueData, input);
        status = SecItemAdd(query, NULL);
    }
    CFRelease(input); CFRelease(update); CFRelease(query);
    return report_status(status);
}
