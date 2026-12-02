import { Dictionary, FormContentType, GetFormParams, Nullable, SaveFormResponse, SaveFormResponseParams, UploadedFile, UploadFormFileParams } from '../models';
import { Captcha } from './captcha';
import { Version } from './version';

function getAllCookies(): { [key: string]: string } {
    return (document.cookie || '').split('; ').reduce(
        (cookies, cookieString) => {
            const parts = cookieString.split('=');
            const name = decode(parts[0]);
            if (name) {
                cookies[name] = decode(parts.slice(1).join('='));
            }
            return cookies;
        },
        {} as { [key: string]: string }
    );
}

function decode(s: string): string {
    try {
        return decodeURIComponent(s);
    } catch (e) {
        return s;
    }
}

function setCookie(key: string, value: string, expiry: Date) {
    document.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(value)}; expires=${expiry.toUTCString()}; path=/;`;
}

const CmsBearerTokenCookie = 'ContensisSecurityBearerToken';
const CmsRefreshTokenCookie = 'ContensisSecurityRefreshToken';
const RefreshTokenCookie = 'RefreshToken';
const RefreshTokenExpiryTime = 15 * 24 * 3600 * 1000; // 15 days

const SCOPE =
    'Security_Administrator ContentType_Read ContentType_Write ContentType_Delete Entry_Read Entry_Write Entry_Delete Project_Read Project_Write Project_Delete Workflow_Administrator';
const GRANT_TYPE = 'contensis_classic_refresh_token';

type RequestOptions = {
    apiUrl: string;
};

type AuthenticateResponse = {
    access_token: string;
    expires_in: number;
    refresh_token: string;
    token_type: string;
};

function isLoggedIn() {
    const cookies = getAllCookies();
    return !!cookies[CmsBearerTokenCookie];
}

async function getBearerToken(options: RequestOptions) {
    const cookies = getAllCookies();
    if (cookies[CmsBearerTokenCookie]) {
        return cookies[CmsBearerTokenCookie];
    }
    const refreshToken = cookies[CmsRefreshTokenCookie] || cookies[RefreshTokenCookie];
    if (!refreshToken) {
        return null;
    }

    try {
        const currentDate = new Date();

        const response = await fetch(`${options.apiUrl}/authenticate/connect/token`, {
            headers: {
                'content-type': 'application/x-www-form-urlencoded;charset=UTF-8'
            },
            body: `scope=${encodeURIComponent(SCOPE)}&grant_type=${encodeURIComponent(GRANT_TYPE)}&refresh_token=${encodeURIComponent(refreshToken)}`,
            method: 'POST',
            mode: 'cors',
            credentials: 'omit'
        });

        if (!response.ok) {
            return null;
        }
        const data: AuthenticateResponse = await response.json();

        const bearerToken = data.access_token;
        const bearerTokenExpiryDate = new Date(currentDate.getTime() + data.expires_in * 1000);
        const newRefreshToken: string = data.refresh_token;
        const refreshTokenExpiryDate = new Date(currentDate.getTime() + RefreshTokenExpiryTime);

        setCookie(CmsBearerTokenCookie, bearerToken, bearerTokenExpiryDate);
        if (newRefreshToken) {
            setCookie(RefreshTokenCookie, newRefreshToken, refreshTokenExpiryDate);
        }
        return bearerToken;
    } catch (e) {
        return null;
    }
}

async function getDefaultHeaders(options: RequestOptions) {
    const bearerToken = await getBearerToken(options);
    const headers: Record<string, string> = {
        'content-type': 'application/json'
    };
    if (bearerToken) {
        headers.authorization = `Bearer ${bearerToken}`;
    }
    return headers;
}

async function getForm({ apiUrl, projectId, formId, language, versionStatus }: GetFormParams, signal: AbortSignal) {
    const query = versionStatus === 'latest' ? `?versionStatus=${versionStatus}` : '';

    const headers = await getDefaultHeaders({ apiUrl });

    const response = await fetch(`${apiUrl}/api/forms/projects/${projectId}/contentTypes/${formId}/languages/${language || 'default'}${query}`, {
        headers,
        method: 'GET',
        mode: 'cors',
        signal
    });

    if (response.ok) {
        const result: FormContentType = await response.json();
        return result;
    } else {
        const error = await response.json();
        return Promise.reject({
            status: response.status,
            statusText: response.statusText,
            message: error?.message,
            error
        });
    }
}

async function saveFormResponse({
    apiUrl,
    projectId,
    formId,
    language,
    formVersionNo,
    versionStatus,
    formResponse,
    captcha
}: SaveFormResponseParams): Promise<SaveFormResponse> {
    const headers = await getDefaultHeaders({ apiUrl });
    const captchaResponse = Version.isPublishedVersion(versionStatus) && !isLoggedIn() ? await Captcha.submit(formId, captcha) : '';

    let url = `${apiUrl}/api/forms/projects/${projectId}/contentTypes/${formId}/languages/${language || 'default'}/entries`;
    url = Version.isPublishedVersion(versionStatus) && formVersionNo ? url : `${url}?contentTypePreviewVersion=${formVersionNo}`;

    const response = await fetch(url, {
        headers: {
            ...headers,
            ...(!!captchaResponse ? { 'g-recaptcha-response': captchaResponse } : {})
        },
        method: 'POST',
        body: JSON.stringify(formResponse),
        mode: 'cors'
    });

    if (response.ok) {
        const result: SaveFormResponse = await response.json();
        return result;
    } else {
        const error = await response.json();
        return Promise.reject({
            status: response.status,
            statusText: response.statusText,
            message: error?.message,
            error
        });
    }
}

type UploadErrorBody = {
    message?: unknown;
    title?: unknown;
    errors?: Dictionary<unknown>;
};

type UploadFailure = {
    status: number;
    statusText: string;
    message: string;
    error: unknown;
};

function uploadFailure(status: number, statusText: string, message: string, error: unknown): UploadFailure {
    return { status, statusText, message, error };
}

function getUploadErrorMessage(body: Nullable<UploadErrorBody>, xhr: XMLHttpRequest) {
    if (typeof body?.message === 'string' && body.message) {
        return body.message;
    }
    if (typeof body?.title === 'string' && body.title) {
        return body.title;
    }
    if (body?.errors && typeof body.errors === 'object') {
        const messages = Object.keys(body.errors).reduce((prev, key) => {
            const value = body.errors?.[key];
            if (Array.isArray(value)) {
                return [...prev, ...value.filter((message): message is string => typeof message === 'string')];
            }
            return typeof value === 'string' ? [...prev, value] : prev;
        }, [] as string[]);
        if (messages.length) {
            return messages.join(' ');
        }
    }
    return xhr.statusText || `Upload failed with status ${xhr.status}`;
}

function parseUploadError(xhr: XMLHttpRequest) {
    let error: Nullable<UploadErrorBody> = null;
    try {
        const parsed: unknown = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        if (parsed && typeof parsed === 'object') {
            error = parsed as UploadErrorBody;
        }
    } catch (e) {
        error = null;
    }
    return uploadFailure(xhr.status, xhr.statusText, getUploadErrorMessage(error, xhr), error);
}

function uploadFormFile({ apiUrl, projectId, formId }: UploadFormFileParams, file: File, onProgress: (percent: number) => void, signal?: AbortSignal): Promise<UploadedFile[]> {
    return new Promise((resolve, reject) => {
        const formData = new FormData();
        formData.append('file', file, file.name);

        const xhr = new XMLHttpRequest();
        let settled = false;
        const onAbort = () => {
            xhr.abort();
        };
        const cleanup = () => {
            if (signal) {
                signal.removeEventListener('abort', onAbort);
            }
        };
        const settle = (fn: () => void) => {
            if (!settled) {
                settled = true;
                cleanup();
                fn();
            }
        };
        const abortError = () => uploadFailure(0, '', 'Upload cancelled', null);

        xhr.open('POST', `${apiUrl}/api/management/projects/${projectId}/forms/${formId}/files`);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
                onProgress(Math.round((event.loaded / event.total) * 100));
            }
        };
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    const body: unknown = JSON.parse(xhr.responseText);
                    const uploaded: unknown[] = Array.isArray(body) ? body : [body];
                    if (
                        !uploaded.length ||
                        uploaded.some((item) => {
                            const uploadedFile = item as Nullable<UploadedFile>;
                            return !uploadedFile || typeof uploadedFile.id !== 'string' || !uploadedFile.id;
                        })
                    ) {
                        throw new Error('Unexpected upload response');
                    }
                    onProgress(100);
                    settle(() => resolve(uploaded as UploadedFile[]));
                } catch (e) {
                    settle(() => reject(uploadFailure(xhr.status, xhr.statusText, 'The upload response was not valid', e)));
                }
            } else {
                settle(() => reject(parseUploadError(xhr)));
            }
        };
        xhr.onerror = () => settle(() => reject(uploadFailure(xhr.status, xhr.statusText, 'Network error during upload', null)));
        xhr.ontimeout = () => settle(() => reject(uploadFailure(xhr.status, xhr.statusText, 'Upload timed out', null)));
        xhr.onabort = () => settle(() => reject(abortError()));

        if (signal?.aborted) {
            settle(() => reject(abortError()));
            return;
        }
        signal?.addEventListener('abort', onAbort);

        xhr.send(formData);
    });
}

export const Api = {
    isLoggedIn,
    getForm,
    saveFormResponse,
    uploadFormFile
};
