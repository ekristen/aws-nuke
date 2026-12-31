package resources

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"

	"github.com/aws/aws-sdk-go-v2/aws"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	fakeS3Bucket   = "pagination-bucket"
	fakeS3Region   = "us-east-1"
	fakeS3SplitKey = "big"
)

// fakeS3Entry is one object version or multipart upload held by fakeS3Transport.
type fakeS3Entry struct {
	key string
	id  string
}

// fakeS3Transport serves ListBuckets, ListObjectVersions and ListMultipartUploads for a single bucket,
// pageSize entries at a time, with the marker semantics of the real S3 API: a key marker on its own
// resumes listing *after* every entry for that key, and only a key marker together with a
// version-id (or upload-id) marker resumes in the middle of a key.
type fakeS3Transport struct {
	bucket   string
	pageSize int
	versions []fakeS3Entry
	uploads  []fakeS3Entry
}

func (f *fakeS3Transport) page(entries []fakeS3Entry, keyMarker, idMarker string) (page []fakeS3Entry, next *fakeS3Entry) {
	sorted := append([]fakeS3Entry(nil), entries...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].key < sorted[j].key })

	start := 0
	if keyMarker != "" {
		start = len(sorted)
		for i, e := range sorted {
			if idMarker != "" && e.key == keyMarker && e.id == idMarker {
				start = i + 1
				break
			}
			if idMarker == "" && e.key > keyMarker {
				start = i
				break
			}
		}
	}

	end := start + f.pageSize
	if end >= len(sorted) {
		return sorted[start:], nil
	}

	return sorted[start:end], &sorted[end-1]
}

func (f *fakeS3Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	q := req.URL.Query()
	var b strings.Builder

	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)

	switch {
	case q.Has("versions"):
		page, next := f.page(f.versions, q.Get("key-marker"), q.Get("version-id-marker"))
		fmt.Fprintf(&b, `<ListVersionsResult><Name>%s</Name><IsTruncated>%t</IsTruncated>`, f.bucket, next != nil)
		if next != nil {
			fmt.Fprintf(&b, `<NextKeyMarker>%s</NextKeyMarker><NextVersionIdMarker>%s</NextVersionIdMarker>`,
				next.key, next.id)
		}
		for _, e := range page {
			fmt.Fprintf(&b, `<Version><Key>%s</Key><VersionId>%s</VersionId><IsLatest>false</IsLatest></Version>`,
				e.key, e.id)
		}
		b.WriteString(`</ListVersionsResult>`)
	case q.Has("uploads"):
		page, next := f.page(f.uploads, q.Get("key-marker"), q.Get("upload-id-marker"))
		fmt.Fprintf(&b, `<ListMultipartUploadsResult><Bucket>%s</Bucket><IsTruncated>%t</IsTruncated>`,
			f.bucket, next != nil)
		if next != nil {
			fmt.Fprintf(&b, `<NextKeyMarker>%s</NextKeyMarker><NextUploadIdMarker>%s</NextUploadIdMarker>`,
				next.key, next.id)
		}
		for _, e := range page {
			fmt.Fprintf(&b, `<Upload><Key>%s</Key><UploadId>%s</UploadId></Upload>`, e.key, e.id)
		}
		b.WriteString(`</ListMultipartUploadsResult>`)
	default:
		fmt.Fprintf(&b, `<ListAllMyBucketsResult><Buckets><Bucket><Name>%s</Name>`+
			`<CreationDate>2024-01-01T00:00:00.000Z</CreationDate></Bucket></Buckets></ListAllMyBucketsResult>`,
			f.bucket)
	}

	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/xml"}},
		Body:       io.NopCloser(strings.NewReader(b.String())),
		Request:    req,
	}, nil
}

func newFakeS3ListerOpts(transport *fakeS3Transport) *nuke.ListerOpts {
	return &nuke.ListerOpts{
		Region:    &nuke.Region{Name: fakeS3Region},
		AccountID: ptr.String("012345678901"),
		Logger:    logrus.WithField("test", true),
		Config: &aws.Config{
			Region:           fakeS3Region,
			Credentials:      aws.AnonymousCredentials{},
			HTTPClient:       &http.Client{Transport: transport},
			RetryMaxAttempts: 1,
		},
	}
}

// A key whose versions straddle a page boundary must not lose the versions on the next page.
func Test_S3ObjectLister_ListsAllVersionsAcrossPages(t *testing.T) {
	a := assert.New(t)

	transport := &fakeS3Transport{
		bucket:   fakeS3Bucket,
		pageSize: 2,
		versions: []fakeS3Entry{
			{key: "a", id: "a1"},
			{key: fakeS3SplitKey, id: "v1"},
			{key: fakeS3SplitKey, id: "v2"},
			{key: fakeS3SplitKey, id: "v3"},
			{key: "c", id: "c1"},
		},
	}

	resources, err := (&S3ObjectLister{}).List(context.TODO(), newFakeS3ListerOpts(transport))
	a.NoError(err)

	got := make([]string, 0, len(resources))
	for _, r := range resources {
		o := r.(*S3Object)
		got = append(got, *o.Key+"#"+*o.VersionID)
	}

	a.ElementsMatch([]string{"a#a1", "big#v1", "big#v2", "big#v3", "c#c1"}, got)
}

// A key with multiple in-progress uploads that straddle a page boundary must not lose uploads.
func Test_S3MultipartUploadLister_ListsAllUploadsAcrossPages(t *testing.T) {
	a := assert.New(t)

	transport := &fakeS3Transport{
		bucket:   fakeS3Bucket,
		pageSize: 2,
		uploads: []fakeS3Entry{
			{key: "a", id: "a1"},
			{key: fakeS3SplitKey, id: "u1"},
			{key: fakeS3SplitKey, id: "u2"},
			{key: fakeS3SplitKey, id: "u3"},
			{key: "c", id: "c1"},
		},
	}

	resources, err := (&S3MultipartUploadLister{}).List(context.TODO(), newFakeS3ListerOpts(transport))
	a.NoError(err)

	got := make([]string, 0, len(resources))
	for _, r := range resources {
		u := r.(*S3MultipartUpload)
		got = append(got, *u.Key+"#"+*u.UploadID)
	}

	a.ElementsMatch([]string{"a#a1", "big#u1", "big#u2", "big#u3", "c#c1"}, got)
}
