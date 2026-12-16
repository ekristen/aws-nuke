package resources

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"

	"github.com/aws/aws-sdk-go/aws"             //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/credentials" //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/session"     //nolint:staticcheck

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const testGlobalAcceleratorARN = "arn:aws:globalaccelerator::012345678901:accelerator/1234abcd-abcd-1234-abcd-1234abcdefgh"

// fakeGlobalAcceleratorTransport answers the Global Accelerator JSON API calls the lister makes.
type fakeGlobalAcceleratorTransport struct{}

func (f *fakeGlobalAcceleratorTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	var body string

	switch req.Header.Get("X-Amz-Target") {
	case "GlobalAccelerator_V20180706.ListAccelerators":
		body = `{"Accelerators":[{"AcceleratorArn":"` + testGlobalAcceleratorARN + `","Name":"test"}]}`
	case "GlobalAccelerator_V20180706.ListTagsForResource":
		body = `{"Tags":[{"Key":"aws-nuke","Value":"ignore"}]}`
	default:
		body = `{}`
	}

	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/x-amz-json-1.1"}},
		Body:       io.NopCloser(strings.NewReader(body)),
		Request:    req,
	}, nil
}

func Test_GlobalAcceleratorLister_ExposesTags(t *testing.T) {
	a := assert.New(t)

	// a custom CA bundle from the environment cannot be applied to the fake transport
	t.Setenv("AWS_CA_BUNDLE", "")

	sess := session.Must(session.NewSession(&aws.Config{
		Region:      aws.String("us-west-2"),
		Credentials: credentials.AnonymousCredentials,
		HTTPClient:  &http.Client{Transport: &fakeGlobalAcceleratorTransport{}},
		MaxRetries:  aws.Int(0),
	}))

	resources, err := (&GlobalAcceleratorLister{}).List(context.TODO(), &nuke.ListerOpts{
		Region:    &nuke.Region{Name: "us-west-2"},
		Session:   sess,
		AccountID: ptr.String("012345678901"),
		Logger:    logrus.WithField("test", true),
	})
	a.NoError(err)
	a.Len(resources, 1)

	props := resources[0].(*GlobalAccelerator).Properties()
	a.Equal(testGlobalAcceleratorARN, props.Get("ARN"))
	a.Equal("ignore", props.Get("tag:aws-nuke"))
}
