package resources

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	libsettings "github.com/ekristen/libnuke/pkg/settings"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

func TestS3ObjectProperties(t *testing.T) {
	tests := []struct {
		bucket       string
		key          string
		creationDate time.Time
		versionID    string
		isLatest     bool
	}{
		{
			bucket:       "test-bucket",
			key:          "test-key",
			creationDate: time.Now(),
			versionID:    "null",
			isLatest:     true,
		},
		{
			bucket:       "test-bucket",
			key:          "test-key",
			creationDate: time.Now(),
			versionID:    "test-version-id",
			isLatest:     false,
		},
	}

	for _, test := range tests {
		t.Run(test.bucket, func(t *testing.T) {
			obj := &S3Object{
				Bucket:       ptr.String(test.bucket),
				Key:          ptr.String(test.key),
				VersionID:    ptr.String(test.versionID),
				CreationDate: ptr.Time(test.creationDate),
				IsLatest:     ptr.Bool(test.isLatest),
			}

			got := obj.Properties()
			assert.Equal(t, test.bucket, got.Get("Bucket"))
			assert.Equal(t, test.key, got.Get("Key"))
			assert.Equal(t, test.versionID, got.Get("VersionID"))
			assert.Equal(t, test.creationDate.Format(time.RFC3339), got.Get("CreationDate"))

			if test.isLatest {
				assert.Equal(t, "true", got.Get("IsLatest"))
			} else {
				assert.Equal(t, "false", got.Get("IsLatest"))
			}

			uri := fmt.Sprintf("s3://%s/%s", test.bucket, test.key)
			if test.versionID != "" && test.versionID != "null" && !test.isLatest {
				uri = fmt.Sprintf("%s#%s", uri, test.versionID)
			}
			assert.Equal(t, uri, obj.String())
		})
	}
}

type s3ObjectTaggingTransport struct {
	tagCalls   int
	lastVerID  string
	lastPath   string
	errCode    string
	bodyXML    string
	listXML    string
	bucketsXML string
}

func (tr *s3ObjectTaggingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	q := req.URL.Query()
	switch {
	case q.Has("tagging"):
		tr.tagCalls++
		tr.lastVerID = q.Get("versionId")
		tr.lastPath = req.URL.Path
		if tr.errCode != "" {
			return s3APIError(req, tr.errCode)
		}
		return s3XMLResponse(req, http.StatusOK, tr.bodyXML)
	case q.Has("versions"):
		return s3XMLResponse(req, http.StatusOK, tr.listXML)
	default:
		return s3XMLResponse(req, http.StatusOK, tr.bucketsXML)
	}
}

func newTestS3ObjectClient(tr http.RoundTripper) *s3.Client {
	return s3.NewFromConfig(aws.Config{
		Region:           fakeS3Region,
		Credentials:      aws.AnonymousCredentials{},
		HTTPClient:       &http.Client{Transport: tr},
		RetryMaxAttempts: 1,
	})
}

func TestS3ObjectFilterObjectTags(t *testing.T) {
	const (
		taggedBucket = "my-bucket"
		taggedKey    = "photo.jpeg"
		tagSetting   = "LoadObjectTags"
		tagXML       = `<Tagging><TagSet><Tag><Key>aws-nuke</Key><Value>ignore</Value></Tag></TagSet></Tagging>`
	)
	enabled := &libsettings.Setting{tagSetting: true}

	t.Run("loads tags when enabled", func(t *testing.T) {
		tr := &s3ObjectTaggingTransport{bodyXML: tagXML}
		obj := &S3Object{
			svc: newTestS3ObjectClient(tr), Bucket: ptr.String(taggedBucket),
			Key: ptr.String(taggedKey), VersionID: ptr.String("v1"), IsLatest: ptr.Bool(true),
		}
		obj.Settings(enabled)

		require.NoError(t, obj.Filter())
		assert.Equal(t, 1, tr.tagCalls)
		assert.Equal(t, "v1", tr.lastVerID)
		assert.Equal(t, "/"+taggedKey, tr.lastPath)
		assert.Equal(t, "ignore", obj.Properties().Get("tag:aws-nuke"))
	})

	t.Run("skips tags when disabled or settings unset", func(t *testing.T) {
		for name, s := range map[string]*libsettings.Setting{
			"nil settings": nil,
			"disabled":     {tagSetting: false},
		} {
			t.Run(name, func(t *testing.T) {
				tr := &s3ObjectTaggingTransport{bodyXML: tagXML}
				obj := &S3Object{svc: newTestS3ObjectClient(tr), Bucket: ptr.String(taggedBucket), Key: ptr.String(taggedKey)}
				if s != nil {
					obj.Settings(s)
				}
				require.NoError(t, obj.Filter())
				assert.Zero(t, tr.tagCalls)
				assert.Empty(t, obj.Tags)
				assert.Empty(t, obj.Properties().Get("tag:aws-nuke"))
			})
		}
	})

	t.Run("loads version tags and skips delete markers from lister", func(t *testing.T) {
		tr := &s3ObjectTaggingTransport{
			bucketsXML: `<ListAllMyBucketsResult><Buckets><Bucket><Name>` + taggedBucket +
				`</Name><CreationDate>2024-01-01T00:00:00.000Z</CreationDate></Bucket></Buckets></ListAllMyBucketsResult>`,
			listXML: `<ListVersionsResult><Name>` + taggedBucket + `</Name><IsTruncated>false</IsTruncated>` +
				`<Version><Key>` + taggedKey + `</Key><VersionId>v1</VersionId><IsLatest>true</IsLatest></Version>` +
				`<DeleteMarker><Key>deleted.txt</Key><VersionId>dm1</VersionId><IsLatest>true</IsLatest></DeleteMarker>` +
				`</ListVersionsResult>`,
			bodyXML: tagXML,
		}
		opts := &nuke.ListerOpts{
			Region: &nuke.Region{Name: fakeS3Region},
			Logger: logrus.WithField("test", true),
			Config: &aws.Config{
				Region: fakeS3Region, Credentials: aws.AnonymousCredentials{},
				HTTPClient: &http.Client{Transport: tr}, RetryMaxAttempts: 1,
			},
		}

		items, err := (&S3ObjectLister{}).List(context.Background(), opts)
		require.NoError(t, err)
		require.Len(t, items, 2)

		ver, dm := items[0].(*S3Object), items[1].(*S3Object)
		ver.Settings(enabled)
		dm.Settings(enabled)
		require.NoError(t, ver.Filter())
		require.NoError(t, dm.Filter())
		assert.Equal(t, 1, tr.tagCalls)
		assert.Equal(t, "ignore", ver.Properties().Get("tag:aws-nuke"))
		assert.Empty(t, dm.Tags)
	})

	t.Run("filters object when GetObjectTagging fails", func(t *testing.T) {
		tr := &s3ObjectTaggingTransport{errCode: "AccessDenied"}
		obj := &S3Object{
			svc: newTestS3ObjectClient(tr), Bucket: ptr.String(taggedBucket),
			Key: ptr.String(taggedKey), VersionID: ptr.String("null"), IsLatest: ptr.Bool(true),
		}
		obj.Settings(enabled)

		err := obj.Filter()
		require.Error(t, err)
		assert.Contains(t, err.Error(), "unable to get object tags")
		assert.Equal(t, 1, tr.tagCalls)
		assert.Empty(t, obj.Tags)
	})
}
